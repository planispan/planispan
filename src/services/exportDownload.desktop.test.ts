// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadExportFile } from "./exportDownload";

type Invoke = (
  cmd: string,
  args?: unknown,
  options?: { headers?: Record<string, string> },
) => Promise<unknown>;

const win = window as Window & { __TAURI_INTERNALS__?: { invoke: Invoke } };
const picked = { path: "/tmp/Plan ñ.csv", name: "Plan ñ.csv" };
const headers = { "x-file-path": encodeURIComponent(picked.path) };

function stubDesktop(respond: (cmd: string, args: unknown) => unknown = () => undefined) {
  const invoke = vi.fn<Invoke>(async (cmd, args) =>
    cmd === "pick_export_path" ? picked : respond(cmd, args),
  );
  win.__TAURI_INTERNALS__ = { invoke };
  return invoke;
}

/** Above the streaming threshold, with a distinct value at every chunk boundary. */
function largeContents() {
  const bytes = new Uint8Array(33 * 1024 * 1024 + 7);
  for (let offset = 0; offset < bytes.length; offset += 4093) bytes[offset] = offset % 251;
  return bytes;
}

describe("downloadExportFile on desktop", () => {
  afterEach(() => {
    delete win.__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it("asks for a path with the suggested name instead of clicking a link", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    const invoke = stubDesktop();

    await expect(downloadExportFile("a,b\r\n", "plan.csv", "text/csv")).resolves.toBe(true);

    expect(invoke.mock.calls[0]).toEqual(["pick_export_path", { suggestedName: "plan.csv" }]);
    const [command, bytes, options] = invoke.mock.calls[1]!;
    expect(command).toBe("write_allowed_file");
    expect(new TextDecoder().decode(bytes as Uint8Array)).toBe("a,b\r\n");
    expect(options).toEqual({ headers });
    expect(click).not.toHaveBeenCalled();
  });

  it("writes every byte of a large export in several chunks", async () => {
    const chunks: Uint8Array[] = [];
    const invoke = stubDesktop((cmd, args) => {
      if (cmd === "write_allowed_file_chunk") chunks.push(args as Uint8Array);
    });
    const contents = largeContents();

    await expect(downloadExportFile(contents, "plan.zip", "application/zip")).resolves.toBe(true);

    expect(chunks.length).toBeGreaterThan(1);
    const written = new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
    expect(written.length).toBe(contents.length);
    expect(written.every((byte, index) => byte === contents[index])).toBe(true);
    expect(invoke.mock.calls[1]![0]).toBe("begin_write_allowed_file");
    expect(invoke.mock.calls.at(-1)![0]).toBe("finish_write_allowed_file");
  });

  it("writes nothing when the dialog is cancelled", async () => {
    const invoke = vi.fn<Invoke>(async () => null);
    win.__TAURI_INTERNALS__ = { invoke };

    await expect(downloadExportFile("x", "plan.json", "application/json")).resolves.toBe(false);

    expect(invoke).toHaveBeenCalledOnce();
  });

  it("aborts a failed chunked write and rejects with the native message", async () => {
    const invoke = stubDesktop((cmd) => {
      if (cmd === "write_allowed_file_chunk") return Promise.reject("Could not save file: full");
    });

    await expect(
      downloadExportFile(largeContents(), "plan.pdf", "application/pdf"),
    ).rejects.toEqual(new Error("Could not save file: full"));

    const commands = invoke.mock.calls.map(([cmd]) => cmd);
    expect(commands.at(-1)).toBe("abort_write_allowed_file");
    expect(commands).not.toContain("finish_write_allowed_file");
  });
});
