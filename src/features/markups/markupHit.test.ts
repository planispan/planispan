// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import type { Markup } from "../../types/domain";
import { hitMarkup, markupHandles, reshapeMarkup } from "./markupHit";

const base = { id: "a", color: "#d92d20", size: 10 };
const points = [
  { x: 100, y: 100 },
  { x: 200, y: 200 },
];
const highlight: Markup = { ...base, type: "highlight", points };
const callout: Markup = { ...base, type: "callout", points, text: "Note" };
const arrow: Markup = { ...base, type: "arrow", points };

describe("hitMarkup", () => {
  it("tells the border of a highlight from its inside", () => {
    expect(hitMarkup(highlight, { x: 101, y: 150 }, 4)).toBe("edge");
    expect(hitMarkup(highlight, { x: 150, y: 150 }, 4)).toBe("inside");
    expect(hitMarkup(highlight, { x: 90, y: 150 }, 4)).toBeNull();
    // Too small to have an inside: it stays reachable.
    const small = { ...highlight, points: [points[0]!, { x: 104, y: 104 }] };
    expect(hitMarkup(small, { x: 102, y: 102 }, 4)).toBe("edge");
  });

  it("takes a callout by its box or its pointer line, and an arrow by its line", () => {
    expect(hitMarkup(callout, { x: 205, y: 205 }, 2)).toBe("edge");
    expect(hitMarkup(callout, { x: 101, y: 101 }, 2)).toBe("edge");
    expect(hitMarkup(callout, { x: 100, y: 200 }, 2)).toBeNull();
    expect(hitMarkup(arrow, { x: 150, y: 151 }, 2)).toBe("edge");
    expect(hitMarkup(arrow, { x: 150, y: 170 }, 2)).toBeNull();
  });
});

describe("reshapeMarkup", () => {
  it("keeps the opposite corner of a highlight, whichever way it was drawn", () => {
    const reversed = { ...highlight, points: [points[1]!, points[0]!] };
    const handles = markupHandles(reversed);
    expect(handles[1]).toEqual({ x: 200, y: 100 });
    expect(reshapeMarkup(reversed, 1, { x: 220, y: 80 }).points).toEqual([
      { x: 100, y: 200 },
      { x: 220, y: 80 },
    ]);
  });

  it("moves only the tip of a callout and either end of an arrow", () => {
    expect(markupHandles(callout)).toEqual([points[0]]);
    expect(reshapeMarkup(callout, 0, { x: 1, y: 2 }).points).toEqual([{ x: 1, y: 2 }, points[1]]);
    expect(reshapeMarkup(arrow, 1, { x: 1, y: 2 }).points).toEqual([points[0], { x: 1, y: 2 }]);
  });
});
