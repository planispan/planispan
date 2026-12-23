import type { LogicalPageBounds, Markup, MarkupStamp, MarkupType, Point } from "../types/domain";

/**
 * Shape and rules of the notes drawn over the plan. The viewer and the annotated PDF both draw
 * from here, so what is exported matches what is on screen. Everything is in page points.
 */
export const MARKUP_TYPES: readonly MarkupType[] = [
  "text",
  "callout",
  "arrow",
  "highlight",
  "stamp",
];

export const MARKUP_LABELS: Record<MarkupType, string> = {
  text: "Text",
  callout: "Callout",
  arrow: "Arrow",
  highlight: "Highlight",
  stamp: "Stamp",
};

export const MARKUP_STAMPS: Record<MarkupStamp, string> = {
  approved: "APPROVED",
  reviewed: "REVIEWED",
  revise: "REVISE",
  void: "VOID",
};

export const MARKUP_POINT_COUNT: Record<MarkupType, number> = {
  text: 1,
  callout: 2,
  arrow: 2,
  highlight: 2,
  stamp: 1,
};

export const MAX_MARKUP_TEXT_LENGTH = 2000;
/** Page points; a page side is at most 14,400. */
export const MIN_MARKUP_SIZE = 1;
export const MAX_MARKUP_SIZE = 2000;
export const MARKUP_LINE_HEIGHT = 1.25;
export const HIGHLIGHT_OPACITY = 0.35;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Width of one line of text at a font size; the stamp measures it in bold. */
export type MeasureText = (line: string, size: number, bold: boolean) => number;

export function isMarkupColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/.test(value);
}

/** Whether a markup can be stored: the right points, a real color and size, and its own content. */
export function isValidMarkup(markup: Markup): boolean {
  const { type, points, color, size, text, stamp, ends, background, id } = markup;
  if (!id.trim() || !MARKUP_TYPES.includes(type) || !isMarkupColor(color)) return false;
  if (!Number.isFinite(size) || size < MIN_MARKUP_SIZE || size > MAX_MARKUP_SIZE) return false;
  if (points.length !== MARKUP_POINT_COUNT[type]) return false;
  if (!points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return false;
  const hasText = type === "text" || type === "callout";
  if (hasText !== (text !== undefined) || (type === "stamp") !== (stamp !== undefined))
    return false;
  if (hasText && (!text!.trim() || text!.length > MAX_MARKUP_TEXT_LENGTH)) return false;
  if (type === "stamp" && !Object.hasOwn(MARKUP_STAMPS, stamp!)) return false;
  if (ends !== undefined && (type !== "arrow" || !["both", "none"].includes(ends))) return false;
  if (background !== undefined && (type !== "text" || background !== true)) return false;
  if (type === "arrow") return points[0]!.x !== points[1]!.x || points[0]!.y !== points[1]!.y;
  if (type === "highlight") return points[0]!.x !== points[1]!.x && points[0]!.y !== points[1]!.y;
  return true;
}

export function markupLines(markup: Pick<Markup, "type" | "text" | "stamp">): string[] {
  return markup.type === "stamp"
    ? [MARKUP_STAMPS[markup.stamp ?? "approved"]]
    : (markup.text ?? "").split("\n");
}

/** Space between the frame of a markup and its text. */
export function markupPadding(markup: Pick<Markup, "type" | "size" | "background">): number {
  if (markup.type === "text") return markup.background ? markup.size * 0.25 : 0;
  return markup.size * 0.5;
}

export function markupStrokeWidth(markup: Pick<Markup, "type" | "size">): number {
  return markup.size * (markup.type === "arrow" || markup.type === "stamp" ? ARROW_STROKE : 0.09);
}

/** The line of an arrow for each point of its size. */
const ARROW_STROKE = 0.14;
/** Sizes offered for a text, in points of the page. */
const TEXT_SIZES = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 60, 72, 96, 120,
  144, 192, 240, 300, 400, 500, 700, 1000, 1400, 2000,
];
/** Widths offered for the line of an arrow, in points of the page. */
const LINE_WIDTHS = [
  0.15, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 60, 80, 120, 180,
  280,
];
const AUTO_TEXT_SCREEN_PX = 16;
const AUTO_LINE_SCREEN_PX = 2.25;

const isLine = (type: MarkupType) => type === "arrow";
const steps = (type: MarkupType) => (isLine(type) ? LINE_WIDTHS : TEXT_SIZES);

/** The number shown for the size of a markup: the height of its text or the width of its line. */
export function shownMarkupSize(type: MarkupType, size: number): number {
  return Math.round((isLine(type) ? size * ARROW_STROKE : size) * 100) / 100;
}

/** The size stored for a number shown. */
export function markupSizeFromShown(type: MarkupType, shown: number): number {
  const size = isLine(type) ? shown / ARROW_STROKE : shown;
  return Math.min(Math.max(size, MIN_MARKUP_SIZE), MAX_MARKUP_SIZE);
}

/** The offered size that is easiest to read at this zoom. */
export function autoMarkupSize(type: MarkupType, zoom: number): number {
  const ideal = (isLine(type) ? AUTO_LINE_SCREEN_PX : AUTO_TEXT_SCREEN_PX) / zoom;
  const distance = (value: number) => Math.abs(Math.log(value / ideal));
  return markupSizeFromShown(
    type,
    steps(type).reduce((best, value) => (distance(value) < distance(best) ? value : best)),
  );
}

/** The next offered size up or down, or the same one at the end of the list. */
export function stepMarkupSize(type: MarkupType, size: number, direction: 1 | -1): number {
  const shown = shownMarkupSize(type, size);
  const next =
    direction === 1
      ? steps(type).find((value) => value > shown)
      : steps(type)
          .filter((value) => value < shown)
          .at(-1);
  return next === undefined ? size : markupSizeFromShown(type, next);
}

/** The numbers to offer around the one in use, which is always among them. */
export function markupSizeChoices(type: MarkupType, size: number, auto: number): number[] {
  const shown = shownMarkupSize(type, size);
  const center = shownMarkupSize(type, auto);
  const near = steps(type).filter((value) => value >= center / 3 && value <= center * 5);
  return [...new Set([...near, shown])].sort((first, second) => first - second);
}

export function boxBetween(first: Point, second: Point): Box {
  return {
    x: Math.min(first.x, second.x),
    y: Math.min(first.y, second.y),
    width: Math.abs(second.x - first.x),
    height: Math.abs(second.y - first.y),
  };
}

/** The frame of a text, callout, highlight or stamp; for an arrow, the box around its line. */
export function markupBox(markup: Markup, measureText: MeasureText): Box {
  const { type, points, size } = markup;
  if (type === "arrow" || type === "highlight") return boxBetween(points[0]!, points[1]!);
  const lines = markupLines(markup);
  const padding = markupPadding(markup);
  const width =
    Math.max(...lines.map((line) => measureText(line, size, type === "stamp"))) + 2 * padding;
  const height = lines.length * size * MARKUP_LINE_HEIGHT + 2 * padding;
  if (type === "stamp")
    return { x: points[0]!.x - width / 2, y: points[0]!.y - height / 2, width, height };
  if (type === "callout") return { ...points[1]!, width, height };
  // The background grows around the letters, which stay where they are.
  return { x: points[0]!.x - padding, y: points[0]!.y - padding, width, height };
}

/** Baseline of the first line; the next ones are `size * MARKUP_LINE_HEIGHT` below. */
export function markupTextOrigin(markup: Markup, box: Box): Point {
  const padding = markupPadding(markup);
  // The cap height leaves the letters centered in their line.
  const ascent = (markup.size * (MARKUP_LINE_HEIGHT + 0.72)) / 2;
  return { x: box.x + padding, y: box.y + padding + ascent };
}

export interface ArrowShape {
  /** The line stops inside the head, so its end never shows past the tip. */
  shaft: [Point, Point];
  head: [Point, Point, Point];
}

/** The heads of an arrow; the line stops inside each one. */
export function arrowParts({ points, size, ends }: Markup): {
  shaft: [Point, Point];
  heads: ArrowShape["head"][];
} {
  const [from, to] = [points[0]!, points[1]!];
  if (ends === "none") return { shaft: [from, to], heads: [] };
  const tip = arrowShape(from, to, size);
  if (ends !== "both") return { shaft: tip.shaft, heads: [tip.head] };
  // Two heads share the line, so neither can take more than half of it.
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const [first, second] = [arrowShape(middle, from, size), arrowShape(middle, to, size)];
  return { shaft: [first.shaft[1], second.shaft[1]], heads: [first.head, second.head] };
}

export function arrowShape(from: Point, to: Point, size: number): ArrowShape {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const headLength = Math.min(size * 0.9, length);
  const direction = length
    ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    : { x: 1, y: 0 };
  const base = { x: to.x - direction.x * headLength, y: to.y - direction.y * headLength };
  const half = headLength * 0.4;
  return {
    shaft: [from, { x: (base.x + to.x) / 2, y: (base.y + to.y) / 2 }],
    head: [
      to,
      { x: base.x - direction.y * half, y: base.y + direction.x * half },
      { x: base.x + direction.y * half, y: base.y - direction.x * half },
    ],
  };
}

/** The pointer line of a callout, from its box to its tip; null when the box covers the tip. */
export function calloutLeader(markup: Markup, box: Box): ArrowShape | null {
  const tip = markup.points[0]!;
  const edge = {
    x: Math.min(Math.max(tip.x, box.x), box.x + box.width),
    y: Math.min(Math.max(tip.y, box.y), box.y + box.height),
  };
  if (edge.x === tip.x && edge.y === tip.y) return null;
  // Leave from the middle of the side that faces the tip, not from a corner.
  if (edge.x === tip.x || Math.abs(edge.y - tip.y) >= Math.abs(edge.x - tip.x)) {
    if (edge.y !== tip.y) edge.x = box.x + box.width / 2;
  } else {
    edge.y = box.y + box.height / 2;
  }
  return arrowShape(edge, tip, markup.size * 0.8);
}

/** Moves markups together by the same amount, as far as they all stay on the page. */
export function moveMarkups(
  markups: readonly Markup[],
  delta: Point,
  bounds: LogicalPageBounds,
): Markup[] {
  const limit = (axis: "x" | "y", max: number) => {
    const values = markups.flatMap(({ points }) => points.map((point) => point[axis]));
    return Math.min(Math.max(delta[axis], -Math.min(...values)), max - Math.max(...values));
  };
  const x = limit("x", bounds.width);
  const y = limit("y", bounds.height);
  return markups.map((markup) => ({
    ...markup,
    points: markup.points.map((point) => ({ x: point.x + x, y: point.y + y })),
  }));
}

/** Moves the box of a callout and leaves its tip on what it points to. */
export function moveCalloutBox(markup: Markup, delta: Point, bounds: LogicalPageBounds): Markup {
  const box = { ...markup, points: [markup.points[1]!] };
  return {
    ...markup,
    points: [markup.points[0]!, moveMarkups([box], delta, bounds)[0]!.points[0]!],
  };
}
