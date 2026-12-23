import { describe, expect, it } from "vitest";
import type { Markup } from "../types/domain";
import {
  arrowParts,
  arrowShape,
  autoMarkupSize,
  calloutLeader,
  isValidMarkup,
  markupBox,
  markupSizeChoices,
  markupSizeFromShown,
  moveCalloutBox,
  moveMarkups,
  shownMarkupSize,
  stepMarkupSize,
} from "./markups";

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
    ["ends on a text", { ...text, ends: "both" }],
    ["unknown ends", { ...arrow, ends: "left" as "both" }],
    ["a background on an arrow", { ...arrow, background: true }],
    ["a background that is off", { ...text, background: false as unknown as true }],
  ])("rejects %s", (_name, markup) => {
    expect(isValidMarkup(markup)).toBe(false);
  });

  it("boxes each type from its own anchor", () => {
    expect(markupBox(text, measure)).toEqual({ x: 50, y: 50, width: 40, height: 25 });
    expect(markupBox(callout, measure)).toEqual({ x: 40, y: 60, width: 30, height: 22.5 });
    expect(markupBox(stamp, measure)).toEqual({ x: 5, y: 38.75, width: 90, height: 22.5 });
    expect(markupBox(highlight, measure)).toEqual({ x: 10, y: 20, width: 30, height: 40 });
    // The background grows around the letters, which stay where they were.
    expect(markupBox({ ...text, background: true }, measure)).toEqual({
      x: 47.5,
      y: 47.5,
      width: 45,
      height: 30,
    });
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

  it("gives an arrow the heads it asks for, never past the middle of a short one", () => {
    expect(arrowParts(arrow).heads).toHaveLength(1);
    expect(arrowParts({ ...arrow, ends: "none" })).toEqual({ shaft: two, heads: [] });
    const short = {
      ...arrow,
      ends: "both" as const,
      points: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
      ],
    };
    const { shaft, heads } = arrowParts(short);
    expect(heads.map((head) => head[0].x)).toEqual([0, 4]);
    expect(heads.map((head) => head[1].x)).toEqual([2, 2]);
    expect(shaft.map((point) => point.x)).toEqual([1, 3]);
  });

  const bounds = { width: 100, height: 100, rotation: 0 as const };

  it("stops a move where the first point of any of them reaches the page edge", () => {
    expect(moveMarkups([arrow], { x: -50, y: 500 }, bounds)[0]!.points).toEqual([
      { x: 0, y: 60 },
      { x: 30, y: 100 },
    ]);
    // Together, so they keep their places among them.
    const [movedArrow, movedText] = moveMarkups([arrow, text], { x: 80, y: 0 }, bounds);
    expect(movedArrow!.points[0]).toEqual({ x: 60, y: 20 });
    expect(movedText!.points[0]).toEqual({ x: 100, y: 50 });
  });

  it("moves the box of a callout and leaves its tip", () => {
    expect(moveCalloutBox(callout, { x: 5, y: 900 }, bounds).points).toEqual([
      two[0],
      { x: 45, y: 100 },
    ]);
  });

  it("offers round sizes: text in points and arrows by the width of their line", () => {
    expect(autoMarkupSize("text", 2)).toBe(8);
    expect(shownMarkupSize("arrow", autoMarkupSize("arrow", 2))).toBe(1);
    expect(shownMarkupSize("arrow", markupSizeFromShown("arrow", 1.5))).toBe(1.5);
    expect(stepMarkupSize("text", 12, 1)).toBe(14);
    expect(stepMarkupSize("text", 13, -1)).toBe(12);
    expect(shownMarkupSize("arrow", stepMarkupSize("arrow", 100 / 7, -1))).toBe(1.5);
    expect(stepMarkupSize("text", 2000, 1)).toBe(2000);
    // The size in use is always there to be shown, even one that is not round.
    expect(markupSizeChoices("text", 13.5, 12)).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12, 13.5, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 60,
    ]);
  });

  it("offers only sizes that can be stored", () => {
    for (const type of ["text", "arrow"] as const)
      for (const zoom of [0.001, 0.05, 1, 40, 1000])
        for (const shown of markupSizeChoices(type, 10, autoMarkupSize(type, zoom)))
          expect(
            isValidMarkup({
              ...(type === "text" ? text : arrow),
              size: markupSizeFromShown(type, shown),
            }),
          ).toBe(true);
  });
});
