import {
  isAbortError,
  pickerWindow,
  tauriInternals,
  type TauriInternals,
} from "./platformFileEnvironment";
import { isProjectFileName, PROJECT_FILE_EXTENSIONS } from "./projectFileExtensions";

export interface PlatformFileWritable {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface PlatformProjectFileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<PlatformFileWritable>;
  queryPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

interface TauriPickedFile {
  path: string;
  name: string;
  mtime?: number | null;
}

const TAURI_STREAM_THRESHOLD_BYTES = 32 * 1024 * 1024;
const TAURI_WRITE_CHUNK_BYTES = 8 * 1024 * 1024;

const OPEN_PROJECT_FILE_TYPES = [
  {
    description: "Planispan project",
    accept: { "application/octet-stream": [...PROJECT_FILE_EXTENSIONS] },
  },
];

function createTauriFileHandle(
  internals: TauriInternals,
  picked: TauriPickedFile,
): PlatformProjectFileHandle {
  return {
    name: picked.name,
    async getFile() {
      const payload = await internals.invoke<ArrayBuffer | Uint8Array | number[]>(
        "read_allowed_file",
        { path: picked.path },
      );
      const bytes =
        payload instanceof ArrayBuffer
          ? new Uint8Array(payload)
          : payload instanceof Uint8Array
            ? payload
            : new Uint8Array(payload);
      const type = /\.pdf$/i.test(picked.name) ? "application/pdf" : "application/octet-stream";
      return new File([bytes as BlobPart], picked.name, {
        type,
        lastModified: picked.mtime ?? Date.now(),
      });
    },
    async createWritable() {
      let pending: Blob | null = null;
      const headers = { "x-file-path": encodeURIComponent(picked.path) };
      const writeChunked = async (blob: Blob) => {
        await internals.invoke<void>("begin_write_allowed_file", {}, { headers });
        try {
          for (let offset = 0; offset < blob.size; offset += TAURI_WRITE_CHUNK_BYTES) {
            const chunk = blob.slice(offset, offset + TAURI_WRITE_CHUNK_BYTES);
            const bytes = new Uint8Array(await chunk.arrayBuffer());
            await internals.invoke<void>("write_allowed_file_chunk", bytes, { headers });
          }
          await internals.invoke<void>("finish_write_allowed_file", {}, { headers });
        } catch (error) {
          await internals
            .invoke<void>("abort_write_allowed_file", {}, { headers })
            .catch(() => undefined);
          throw error;
        }
      };
      return {
        async write(data: Blob) {
          pending = data;
        },
        async close() {
          if (!pending) return;
          const blob = pending;
          if (blob.size > TAURI_STREAM_THRESHOLD_BYTES) {
            await writeChunked(blob);
          } else {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            await internals.invoke<void>("write_allowed_file", bytes, { headers });
          }
          pending = null;
        },
        async abort() {
          pending = null;
        },
      };
    },
  };
}

export function supportsDirectFileOpen(): boolean {
  return tauriInternals() !== null || typeof pickerWindow()?.showOpenFilePicker === "function";
}

export function supportsDirectFileSave(): boolean {
  return tauriInternals() !== null || typeof pickerWindow()?.showSaveFilePicker === "function";
}

/** Opens a new or legacy project file via the native picker and returns both File and writable handle. */
export async function openDirectProjectFile(): Promise<{
  file: File;
  handle: PlatformProjectFileHandle;
} | null> {
  const tauri = tauriInternals();
  if (tauri) {
    const picked = await tauri.invoke<TauriPickedFile | null>("open_project_file");
    if (!picked) return null;
    const handle = createTauriFileHandle(tauri, picked);
    return { file: await handle.getFile(), handle };
  }
  const showOpen = pickerWindow()?.showOpenFilePicker;
  if (typeof showOpen !== "function") return null;
  try {
    const [handle] = await showOpen({
      multiple: false,
      excludeAcceptAllOption: false,
      types: OPEN_PROJECT_FILE_TYPES,
    });
    if (!handle) return null;
    return { file: await handle.getFile(), handle };
  } catch (error) {
    if (isAbortError(error)) return null;
    throw error;
  }
}

export type PreparedProjectWrite = (blob: Blob) => Promise<PlatformProjectFileHandle>;

/** Called after selecting the browser handle; Tauri opens its own native save dialog here. */
export async function prepareProjectWrite(
  suggestedName: string,
  target: PlatformProjectFileHandle | null,
) {
  if (!target) {
    const tauri = tauriInternals();
    if (!tauri) return null;
    const picked = await tauri.invoke<TauriPickedFile | null>("pick_save_project_path", {
      suggestedName,
    });
    if (!picked) return null;
    target = createTauriFileHandle(tauri, picked);
  }
  const handle = target;
  await ensureWritePermission(handle);
  return async (blob: Blob) => {
    await writeProject(handle, blob);
    return handle;
  };
}

/** Desktop only: asks where to save an export and writes it there. False means cancelled. */
export async function saveExportFile(blob: Blob, suggestedName: string): Promise<boolean> {
  const tauri = tauriInternals();
  if (!tauri) throw new Error("Native export is only available in the desktop app.");
  try {
    const picked = await tauri.invoke<TauriPickedFile | null>("pick_export_path", {
      suggestedName,
    });
    if (!picked) return false;
    // The handle is used once and dropped: an export never becomes the linked project file.
    await writeProject(createTauriFileHandle(tauri, picked), blob);
    return true;
  } catch (error) {
    // Rust commands reject with plain strings; the export error UI reads Error messages.
    throw error instanceof Error ? error : new Error(String(error));
  }
}

/** Stays below the native timeout, so a slow save ends in the frontend's own answer. */
const CLOSE_SAVE_TIMEOUT_MS = 5_000;
const CLOSE_SAVE_ROUNDS = 5;
/** Lets React commit what the exit handlers changed, such as an unflushed note. */
const CLOSE_RENDER_DELAY_MS = 50;

export interface CloseGuardProbe {
  hasUnsavedChanges(): boolean;
  confirmsChanges(): boolean;
  /** Saves a change the autosave timer is still holding. */
  flushAutosave(): void;
  /** Resolves once the saves in progress end; rejected entries are failed saves. */
  pendingSaves(): Promise<PromiseSettledResult<unknown>[]>;
}

async function needsCloseConfirmation(probe: CloseGuardProbe): Promise<boolean> {
  let changed = probe.hasUnsavedChanges();
  let failed = false;
  let expired = false;
  let timer: number | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), CLOSE_SAVE_TIMEOUT_MS);
  });
  for (let round = 0; round < CLOSE_SAVE_ROUNDS; round += 1) {
    // The webview never fires this for a native close: it runs the exit save and note flush.
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await new Promise((resolve) => window.setTimeout(resolve, CLOSE_RENDER_DELAY_MS));
    changed ||= probe.hasUnsavedChanges();
    probe.flushAutosave();
    const results = await Promise.race([probe.pendingSaves(), deadline]);
    if (!results) {
      expired = true;
      break;
    }
    failed ||= results.some((result) => result.status === "rejected");
    if (!probe.hasUnsavedChanges()) break;
  }
  window.clearTimeout(timer);
  return expired || failed || probe.hasUnsavedChanges() || (changed && probe.confirmsChanges());
}

/** Desktop only: saves pending work when the native window is asked to close. */
export function installCloseGuard(probe: CloseGuardProbe): () => void {
  const tauri = tauriInternals();
  if (!tauri) return () => undefined;
  let latest = 0;
  const handleCloseRequest = () => {
    const request = ++latest;
    void needsCloseConfirmation(probe)
      .catch((error) => {
        console.error("Could not save before closing.", error);
        return true;
      })
      .then(async (needsConfirmation) => {
        // Only the newest request may answer: the native side has dropped older ones.
        if (request !== latest) return;
        await tauri.invoke<void>("finish_close", { needsConfirmation });
      })
      .catch((error) => {
        console.error("Could not answer the close request.", error);
      });
  };
  window.addEventListener("planispan:close-request", handleCloseRequest);
  void tauri.invoke<void>("set_close_guard").catch((error) => {
    console.error("Could not register the close guard.", error);
  });
  return () => {
    latest += 1;
    window.removeEventListener("planispan:close-request", handleCloseRequest);
  };
}

/** Connects PWA `launchQueue` or Tauri desktop OS file launches (current and legacy projects, plus PDFs). */
export function installLaunchQueueConsumer(
  onProjectFile: (file: File, handle: PlatformProjectFileHandle) => void,
  onPdfFile: (file: File) => void,
  onError: (message: string) => void,
): () => void {
  const tauri = tauriInternals();
  if (tauri) {
    let active = true;
    const consumePending = () => {
      if (!active) return;
      void tauri
        .invoke<TauriPickedFile | null>("take_launched_file")
        .then(async (picked) => {
          if (!picked || !active) return;
          const handle = createTauriFileHandle(tauri, picked);
          const file = await handle.getFile();
          if (!active) return;
          if (isProjectFileName(file.name)) onProjectFile(file, handle);
          else onPdfFile(file);
        })
        .catch((error) => {
          console.error("Could not open launched desktop file.", error);
          if (!active) return;
          // Rust commands reject with plain strings.
          const reason = error instanceof Error ? error.message : String(error);
          onError(`Could not open the file. ${reason}`);
        });
    };
    window.addEventListener("planispan:open-file", consumePending);
    consumePending();
    return () => {
      active = false;
      window.removeEventListener("planispan:open-file", consumePending);
    };
  }
  const queue = pickerWindow()?.launchQueue;
  if (!queue || typeof queue.setConsumer !== "function") return () => undefined;
  let active = true;
  queue.setConsumer((params) => {
    if (!active) return;
    const handle = params.files?.[0];
    if (!handle) return;
    void handle
      .getFile()
      .then((file) => {
        if (!active) return;
        if (isProjectFileName(file.name)) onProjectFile(file, handle);
        else onPdfFile(file);
      })
      .catch((error) => {
        console.error("Could not open launched file.", error);
      });
  });
  return () => {
    active = false;
  };
}
async function ensureWritePermission(handle: PlatformProjectFileHandle): Promise<void> {
  if (typeof handle.queryPermission === "function") {
    const state = await handle.queryPermission({ mode: "readwrite" });
    if (state === "granted") return;
  }
  if (typeof handle.requestPermission === "function") {
    const state = await handle.requestPermission({ mode: "readwrite" });
    if (state !== "granted") {
      throw new Error("Permission to write to this project file was denied.");
    }
  }
}

async function writeProject(target: PlatformProjectFileHandle, blob: Blob) {
  const writable = await target.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    await writable.abort?.().catch(() => undefined);
    throw error;
  }
}
