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
  type: "SET_MARKUPS",
  pageNumber,
  markups: [markup],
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
    const remove = (id: string): SessionAction => ({
      type: "REMOVE_MARKUPS",
      pageNumber: 1,
      ids: [id],
    });
    expect(run(set(note), set(stamp), remove("note")).session!.pages[1]!.markups).toEqual([stamp]);
    expect(run(set(note), remove("note")).session!.pages[1]).not.toHaveProperty("markups");
  });

  it("changes nothing, so there is nothing to undo, when a markup is the same or unknown", () => {
    const state = run(set(note));
    expect(sessionReducer(state, set({ ...note })).session).toBe(state.session);
    const remove: SessionAction = { type: "REMOVE_MARKUPS", pageNumber: 1, ids: ["other"] };
    expect(sessionReducer(state, remove).session).toBe(state.session);
  });

  it("changes several at once, and none when one of them is not valid", () => {
    const moved = [note, stamp].map((markup) => ({ ...markup, color: "#000000" }));
    const setAll = (markups: Markup[]): SessionAction => ({
      type: "SET_MARKUPS",
      pageNumber: 1,
      markups,
    });
    expect(run(set(note), set(stamp), setAll(moved)).session!.pages[1]!.markups).toEqual(moved);
    const { session, error } = run(set(note), setAll([moved[0]!, { ...stamp, size: 0 }]));
    expect(error).not.toBeNull();
    expect(session!.pages[1]!.markups).toEqual([note]);
  });

  it("brings markups to the front or the back in the order they had", () => {
    const third = { ...note, id: "third" };
    const arrange = (to: "front" | "back", ...ids: string[]): SessionAction => ({
      type: "ARRANGE_MARKUPS",
      pageNumber: 1,
      ids,
      to,
    });
    const state = run(set(note), set(stamp), set(third));
    const order = (action: SessionAction) =>
      sessionReducer(state, action).session!.pages[1]!.markups!.map((markup) => markup.id);
    expect(order(arrange("front", "stamp", "note"))).toEqual(["third", "note", "stamp"]);
    expect(order(arrange("back", "third"))).toEqual(["third", "note", "stamp"]);
    expect(sessionReducer(state, arrange("front", "third")).session).toBe(state.session);
    expect(sessionReducer(state, arrange("back", "gone")).session).toBe(state.session);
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
