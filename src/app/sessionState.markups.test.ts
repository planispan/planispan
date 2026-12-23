import { describe, expect, it } from "vitest";
import { deepFreeze } from "../test/deepFreeze";
import type { Markup } from "../types/domain";
import { createEmptySession, sessionReducer, type SessionAction } from "./sessionState";

const note: Markup = {
  id: "note",
  type: "text",
  points: [{ x: 10, y: 20 }],
  color: "#d92d20",
  size: 12,
  text: "Check",
};
const stamp: Markup = {
  id: "stamp",
  type: "stamp",
  points: [{ x: 50, y: 60 }],
  color: "#d92d20",
  size: 12,
  stamp: "approved",
};

function run(...actions: SessionAction[]) {
  const session = createEmptySession({ name: "plan.pdf", size: 1, lastModified: 1 }, 2);
  return actions.reduce(
    (state, action) => deepFreeze(sessionReducer(state, deepFreeze(action))),
    deepFreeze({ session, error: null }) as Parameters<typeof sessionReducer>[0],
  );
}
const set = (markup: Markup, pageNumber = 1): SessionAction => ({
  type: "SET_MARKUP",
  pageNumber,
  markup,
});

describe("markups in the session", () => {
  it("adds markups in order and replaces one in its place", () => {
    const moved = { ...note, points: [{ x: 1, y: 2 }] };
    const { session, error } = run(set(note), set(stamp), set(moved));
    expect(error).toBeNull();
    expect(session!.pages[1]!.markups).toEqual([moved, stamp]);
    expect(session!.pages[2]).not.toHaveProperty("markups");
  });

  it("leaves no list behind when the last one is removed", () => {
    const remove = (id: string): SessionAction => ({ type: "REMOVE_MARKUP", pageNumber: 1, id });
    expect(run(set(note), set(stamp), remove("note")).session!.pages[1]!.markups).toEqual([stamp]);
    expect(run(set(note), remove("note")).session!.pages[1]).not.toHaveProperty("markups");
  });

  it("changes nothing, so there is nothing to undo, when a markup is the same or unknown", () => {
    const state = run(set(note));
    expect(sessionReducer(state, set({ ...note })).session).toBe(state.session);
    const remove: SessionAction = { type: "REMOVE_MARKUP", pageNumber: 1, id: "other" };
    expect(sessionReducer(state, remove).session).toBe(state.session);
  });

  it("refuses a markup that could not be loaded again", () => {
    for (const markup of [
      { ...note, text: "  " },
      { ...note, points: [] },
      { ...note, size: 0 },
      { ...stamp, color: "red" },
    ]) {
      const { session, error } = run(set(markup));
      expect(error).not.toBeNull();
      expect(session!.pages[1]).not.toHaveProperty("markups");
    }
  });

  it("does not touch the measurements of the page", () => {
    const before = run();
    const after = sessionReducer(before, set(note));
    expect(after.session!.pages[1]!.measurements).toBe(before.session!.pages[1]!.measurements);
  });
});
