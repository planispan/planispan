import { describe, expect, it } from "vitest";
import type { Markup } from "../types/domain";
import { arrowShape, calloutLeader, isValidMarkup, markupBox, moveMarkup } from "./markups";

const base = { id: "m", color: "#ff0000", size: 10 };
const one = [{ x: 50, y: 50 }];
const two = [
  { x: 10, y: 20 },
  { x: 40, y: 60 },
];
const text: Markup = { ...base, type: "text", points: one, text: "ab\nabcd" };
const callout: Markup = { ...base, type: "callout", points: two, text: "ab" };
const arrow: Markup = { ...base, type: "arrow", points: two };
const highlight: Markup = { ...base, type: "highlight", points: two };
const stamp: Markup = { ...base, type: "stamp", points: one, stamp: "void" };
const measure = (line: string, size: number, bold: boolean) => line.length * size * (bold ? 2 : 1);

describe("markups", () => {
  it.each([text, callout, arrow, highlight, stamp])("accepts a $type", (markup) => {
    expect(isValidMarkup(markup)).toBe(true);
  });

  it.each<[string, Markup]>([
    ["blank text", { ...text, text: " " }],
    ["a callout without text", { ...callout, text: undefined }],
    ["an arrow with text", { ...arrow, text: "a" }],
    ["an arrow of no length", { ...arrow, points: [two[0]!, two[0]!] }],
    [
      "a flat highlight",
      {
        ...highlight,
        points: [
          { x: 1, y: 1 },
          { x: 5, y: 1 },
        ],
      },
    ],
    ["a stamp without a stamp", { ...stamp, stamp: undefined }],
    ["a missing point", { ...callout, points: one }],
    ["a huge size", { ...text, size: 2001 }],
  ])("rejects %s", (_name, markup) => {
    expect(isValidMarkup(markup)).toBe(false);
  });

  it("boxes each type from its own anchor", () => {
    expect(markupBox(text, measure)).toEqual({ x: 50, y: 50, width: 40, height: 25 });
    expect(markupBox(callout, measure)).toEqual({ x: 40, y: 60, width: 30, height: 22.5 });
    expect(markupBox(stamp, measure)).toEqual({ x: 5, y: 38.75, width: 90, height: 22.5 });
    expect(markupBox(highlight, measure)).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it.each([
    ["left", { x: 0, y: 110 }, { x: 100, y: 110 }],
    ["right", { x: 300, y: 110 }, { x: 200, y: 110 }],
    ["above", { x: 150, y: 0 }, { x: 150, y: 100 }],
    ["below", { x: 150, y: 300 }, { x: 150, y: 120 }],
  ])("leaves a callout from the side facing a tip %s", (_side, tip, start) => {
    const box = { x: 100, y: 100, width: 100, height: 20 };
    const leader = calloutLeader({ ...callout, points: [tip, { x: 100, y: 100 }] }, box)!;

    expect(leader.shaft[0]).toEqual(start);
    expect(leader.head[0]).toEqual(tip);
  });

  it("has no leader when the box covers the tip", () => {
    const box = { x: 0, y: 0, width: 100, height: 100 };
    expect(calloutLeader(callout, box)).toBeNull();
  });

  it("shortens the head of an arrow shorter than it", () => {
    const { head, shaft } = arrowShape({ x: 0, y: 0 }, { x: 4, y: 0 }, 10);

    expect(head[1].x).toBe(0);
    expect(head[1].y).toBeCloseTo(1.6);
    expect(shaft[1]).toEqual({ x: 2, y: 0 });
  });

  it("stops a move where the first point reaches the page edge", () => {
    const bounds = { width: 100, height: 100, rotation: 0 as const };

    expect(moveMarkup(arrow, { x: -50, y: 500 }, bounds).points).toEqual([
      { x: 0, y: 60 },
      { x: 30, y: 100 },
    ]);
  });
});
