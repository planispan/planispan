import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptySession } from "../app/sessionState";
import type { CurrentSession, Markup } from "../types/domain";
import { replaceSavedSession, resetPersistenceForTests } from "./persistence";
import { deserializeSession, serializeSession } from "./persistenceCodec";
import { loadUndoHistory, writeUndoHistory } from "./undoHistoryStorage";

const markups: Markup[] = [
  { id: "t", type: "text", points: [{ x: 1, y: 2 }], color: "#ff0000", size: 12, text: "a\nb" },
  {
    id: "c",
    type: "callout",
    points: [
      { x: 1, y: 2 },
      { x: 30, y: 40 },
    ],
    color: "#00ff00",
    size: 12,
    text: "Check",
  },
  {
    id: "a",
    type: "arrow",
    points: [
      { x: 1, y: 2 },
      { x: 30, y: 2 },
    ],
    color: "#0000ff",
    size: 12,
  },
  {
    id: "h",
    type: "highlight",
    points: [
      { x: 1, y: 2 },
      { x: 30, y: 40 },
    ],
    color: "#ffff00",
    size: 12,
  },
  { id: "s", type: "stamp", points: [{ x: 50, y: 50 }], color: "#ff0000", size: 20, stamp: "void" },
  {
    id: "b",
    type: "text",
    points: [{ x: 5, y: 6 }],
    color: "#ff0000",
    size: 12,
    text: "Filled",
    background: true,
  },
  ...(["both", "none"] as const).map((ends): Markup => ({
    id: ends,
    type: "arrow",
    points: [
      { x: 1, y: 2 },
      { x: 30, y: 2 },
    ],
    color: "#0000ff",
    size: 12,
    ends,
  })),
];

function emptySession(): CurrentSession {
  return createEmptySession({ name: "plan.pdf", size: 3, lastModified: 1 }, 2);
}

function withMarkups(list: unknown): CurrentSession {
  const session = emptySession();
  session.pages[1] = { ...session.pages[1]!, markups: list as Markup[] };
  return session;
}

beforeEach(resetPersistenceForTests);
afterEach(resetPersistenceForTests);

describe("markup persistence", () => {
  it("round-trips every markup type and leaves pages without markups alone", () => {
    const session = withMarkups(markups);
    const restored = deserializeSession(serializeSession(session));

    expect(restored).toEqual(session);
    expect(restored.pages[2]).not.toHaveProperty("markups");
    expect(serializeSession(emptySession())).not.toContain("markups");
  });

  it("drops an empty list and unknown keys when loading", () => {
    const empty = deserializeSession(JSON.stringify(withMarkups([])));
    expect(empty.pages[1]).not.toHaveProperty("markups");

    const extra = withMarkups([{ ...markups[0], extra: true }]);
    expect(deserializeSession(JSON.stringify(extra)).pages[1]!.markups).toEqual([markups[0]]);
  });

  it("migrates V21 by only changing the version", () => {
    const session = emptySession();
    const migrated = deserializeSession(JSON.stringify({ ...session, schemaVersion: 21 }));

    expect(migrated).toEqual(session);
    expect(migrated.pages[1]).not.toHaveProperty("markups");
  });

  it.each([1, 15, 20, 21])("rejects markups in a V%i session", (schemaVersion) => {
    const stored = JSON.stringify({ ...withMarkups(markups), schemaVersion });
    expect(() => deserializeSession(stored)).toThrow();
  });

  it.each([
    ["not a list", {}],
    ["a null entry", [null]],
    ["a numeric id", [{ ...markups[0], id: 1 }]],
    ["missing points", [{ ...markups[0], points: undefined }]],
    ["a null point", [{ ...markups[0], points: [null] }]],
    ["a numeric text", [{ ...markups[0], text: 1 }]],
    ["a stamp that is not a string", [{ ...markups[4], stamp: ["void"] }]],
    ["ends that are not a string", [{ ...markups[2], ends: ["both"] }]],
    ["unknown ends", [{ ...markups[2], ends: "tail" }]],
    ["a background that is off", [{ ...markups[0], background: false }]],
    ["an invalid color", [{ ...markups[0], color: "red" }]],
    ["duplicate ids", [markups[0], markups[0]]],
  ])("rejects %s", (_name, list) => {
    const session = withMarkups(list);
    expect(() => serializeSession(session)).toThrow("page 1");
    expect(() => deserializeSession(JSON.stringify(session))).toThrow("page 1");
  });

  it("keeps markups in the stored undo history", async () => {
    const session = emptySession();
    const revision = await replaceSavedSession(session, new Blob(["pdf"]), null, "project");
    const history = { undo: [withMarkups(markups)], redo: [session] };

    await expect(writeUndoHistory("project", revision, history)).resolves.toBe(true);
    await expect(loadUndoHistory("project", revision, session)).resolves.toEqual(history);
  });
});
