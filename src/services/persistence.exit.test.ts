import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptySession } from "../app/sessionState";
import type { CurrentSession } from "../types/domain";
import { readExitCopies } from "./exitCopy";
import {
  beginSessionMetadataSaveOnPageExit,
  listSavedProjects,
  loadSavedSession,
  replaceSavedSession,
  resetPersistenceForTests,
  saveSessionMetadata,
} from "./persistence";

const pdf = new Blob(["%PDF-1.7 test"], { type: "application/pdf" });
const original = createEmptySession({ name: "plan.pdf", size: pdf.size, lastModified: 1 }, 1);
const inUnit = (displayUnit: "mm" | "cm" | "m"): CurrentSession => ({
  ...original,
  settings: { ...original.settings, displayUnit },
});
const savedUnit = async () => (await loadSavedSession())!.session.settings.displayUnit;

// jsdom cannot store a Blob, so the browser storage is a stand-in.
const stored = new Map<string, string>();
const localStorage = {
  get length() {
    return stored.size;
  },
  key: (index: number) => [...stored.keys()][index] ?? null,
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
};

let revision: string;
beforeEach(async () => {
  await resetPersistenceForTests();
  stored.clear();
  vi.stubGlobal("window", { localStorage });
  revision = await replaceSavedSession(inUnit("m"), pdf, null, "plan");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await resetPersistenceForTests();
});

/** The page closes as soon as the exit save starts: its transaction never writes. */
async function closeAtOnce(session: CurrentSession, during = () => revision) {
  const transaction = vi.spyOn(IDBDatabase.prototype, "transaction");
  const save = beginSessionMetadataSaveOnPageExit(session, during, pdf)!;
  (transaction.mock.results.at(-1)!.value as IDBTransaction).abort();
  transaction.mockRestore();
  await expect(save).rejects.toThrow();
}

describe("a page that closes before its save is written", () => {
  it("gets its last change back at the next start, also in the list of projects", async () => {
    await closeAtOnce(inUnit("mm"));
    expect(await savedUnit()).toBe("mm");
    expect(readExitCopies()).toEqual([]);
    expect(await listSavedProjects()).toHaveLength(1);
    // It is an ordinary save now: what comes next follows from it.
    const loaded = (await loadSavedSession())!;
    await saveSessionMetadata(inUnit("cm"), loaded.revision, pdf);
    expect(await savedUnit()).toBe("cm");
  });

  it("gets it back when a save already under way finished first", async () => {
    const earlier = saveSessionMetadata(inUnit("cm"), revision, pdf);
    await closeAtOnce(inUnit("mm"));
    await earlier;
    expect(await savedUnit()).toBe("mm");
  });

  it("keeps no copy once the save finishes", async () => {
    const save = beginSessionMetadataSaveOnPageExit(inUnit("mm"), () => revision, pdf);
    expect(readExitCopies()).toHaveLength(1);
    await save;
    expect(readExitCopies()).toEqual([]);
    expect(await savedUnit()).toBe("mm");
  });

  it("does not undo what another tab saved afterwards", async () => {
    await closeAtOnce(inUnit("mm"));
    await saveSessionMetadata(inUnit("cm"), revision, pdf);
    expect(await savedUnit()).toBe("cm");
    expect(readExitCopies()).toEqual([]);
  });

  it("keeps the copy of each tab: one left behind does not hide the good one", async () => {
    const newest = await saveSessionMetadata(inUnit("cm"), revision, pdf);
    await closeAtOnce(inUnit("mm"), () => newest);
    // Another tab that had not seen the last save closes after it.
    await closeAtOnce(inUnit("m"));
    expect(await savedUnit()).toBe("mm");
    expect(readExitCopies()).toEqual([]);
  });

  it("does not replace the saved plan with a copy that cannot be read", async () => {
    localStorage.setItem(
      "planispan.exit-copy.broken",
      JSON.stringify({ revisions: [revision], serialized: "{broken" }),
    );
    expect(await savedUnit()).toBe("m");
    expect(readExitCopies()).toEqual([]);
  });

  it("still saves when there is no room for the copy", async () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await beginSessionMetadataSaveOnPageExit(inUnit("mm"), () => revision, pdf);
    expect(await savedUnit()).toBe("mm");
  });

  it("keeps the copy for another start when it cannot be written", async () => {
    await closeAtOnce(inUnit("mm"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(await savedUnit()).toBe("m");
    put.mockRestore();
    expect(await savedUnit()).toBe("mm");
  });
});
