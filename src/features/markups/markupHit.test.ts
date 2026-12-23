// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import type { Markup } from "../../types/domain";
import { findMarkupHandle, hitMarkup, markupHandles, reshapeMarkup } from "./markupHit";

const base = { id: "a", color: "#d92d20", size: 10 };
const points = [
  { x: 100, y: 100 },
  { x: 200, y: 200 },
];
const highlight: Markup = { ...base, type: "highlight", points };
const callout: Markup = { ...base, type: "callout", points, text: "Note" };
const arrow: Markup = { ...base, type: "arrow", points };

describe("hitMarkup", () => {
  it("tells the open inside of a highlight from the rest", () => {
    expect(hitMarkup(highlight, { x: 101, y: 150 }, 4)).toBe("body");
    expect(hitMarkup(highlight, { x: 150, y: 150 }, 4)).toBe("inside");
    expect(hitMarkup(highlight, { x: 90, y: 150 }, 4)).toBeNull();
    // Too small to have an inside: it stays reachable.
    const small = { ...highlight, points: [points[0]!, { x: 104, y: 104 }] };
    expect(hitMarkup(small, { x: 102, y: 102 }, 4)).toBe("body");
  });

  it("takes a callout by its box or its pointer line, and an arrow by its line", () => {
    expect(hitMarkup(callout, { x: 205, y: 205 }, 2)).toBe("body");
    expect(hitMarkup(callout, { x: 101, y: 101 }, 2)).toBe("leader");
    expect(hitMarkup(callout, { x: 100, y: 200 }, 2)).toBeNull();
    expect(hitMarkup(arrow, { x: 150, y: 151 }, 2)).toBe("body");
    expect(hitMarkup(arrow, { x: 150, y: 170 }, 2)).toBeNull();
  });
});

describe("reshapeMarkup", () => {
  const nowhere = { x: 0, y: 0 };

  it("keeps the opposite corner of a highlight, whichever way it was drawn", () => {
    const reversed = { ...highlight, points: [points[1]!, points[0]!] };
    expect(markupHandles(reversed)[1]!.at).toEqual({ x: 200, y: 100 });
    expect(reshapeMarkup(reversed, 1, nowhere, { x: 220, y: 80 }).points).toEqual([
      { x: 100, y: 200 },
      { x: 220, y: 80 },
    ]);
  });

  it("moves only the tip of a callout and either end of an arrow", () => {
    expect(markupHandles(callout)[0]!.at).toEqual(points[0]);
    const to = { x: 1, y: 2 };
    expect(reshapeMarkup(callout, 0, nowhere, to).points).toEqual([to, points[1]]);
    expect(reshapeMarkup(arrow, 1, nowhere, to).points).toEqual([points[0], to]);
  });

  it("scales a text from its corner, in round sizes and within the limits", () => {
    const from = markupHandles(callout)[1]!.at;
    const twice = { x: 2 * from.x - 200, y: 2 * from.y - 200 };
    expect(reshapeMarkup(callout, 1, from, twice)).toEqual({ ...callout, size: 20 });
    expect(reshapeMarkup(callout, 1, from, nowhere).size).toBe(1);
    expect(reshapeMarkup(callout, 1, from, { x: 1e6, y: 1e6 }).size).toBe(2000);
  });

  it("leaves the middle of a small text free to move it", () => {
    const small: Markup = { ...base, type: "text", points: [points[0]!], text: "i", size: 4 };
    const { x, y } = markupHandles(small, 2)[0]!.at;
    expect(findMarkupHandle(small, { x, y }, 10, 2)).toBe(0);
    expect(findMarkupHandle(small, { x: 100.5, y: 102 }, 10, 2)).toBeNull();
  });
});
