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
  const { type, points, color, size, text, stamp, id } = markup;
  if (!id.trim() || !MARKUP_TYPES.includes(type) || !isMarkupColor(color)) return false;
  if (!Number.isFinite(size) || size < MIN_MARKUP_SIZE || size > MAX_MARKUP_SIZE) return false;
  if (points.length !== MARKUP_POINT_COUNT[type]) return false;
  if (!points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return false;
  const hasText = type === "text" || type === "callout";
  if (hasText !== (text !== undefined) || (type === "stamp") !== (stamp !== undefined))
    return false;
  if (hasText && (!text!.trim() || text!.length > MAX_MARKUP_TEXT_LENGTH)) return false;
  if (type === "stamp" && !Object.hasOwn(MARKUP_STAMPS, stamp!)) return false;
  if (type === "arrow") return points[0]!.x !== points[1]!.x || points[0]!.y !== points[1]!.y;
  if (type === "highlight") return points[0]!.x !== points[1]!.x && points[0]!.y !== points[1]!.y;
  return true;
}

export function markupLines(markup: Pick<Markup, "type" | "text" | "stamp">): string[] {
  return markup.type === "stamp"
    ? [MARKUP_STAMPS[markup.stamp ?? "approved"]]
    : (markup.text ?? "").split("\n");
}

/** Space between the frame of a callout or stamp and its text. */
export function markupPadding(markup: Pick<Markup, "type" | "size">): number {
  return markup.type === "text" ? 0 : markup.size * 0.5;
}

export function markupStrokeWidth(markup: Pick<Markup, "type" | "size">): number {
  return markup.size * (markup.type === "arrow" || markup.type === "stamp" ? 0.14 : 0.09);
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
  const { x, y } = points[type === "callout" ? 1 : 0]!;
  return { x, y, width, height };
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

/** Moves every point by the same amount, as far as they all stay on the page. */
export function moveMarkup(markup: Markup, delta: Point, bounds: LogicalPageBounds): Markup {
  const limit = (axis: "x" | "y", max: number) => {
    const values = markup.points.map((point) => point[axis]);
    return Math.min(Math.max(delta[axis], -Math.min(...values)), max - Math.max(...values));
  };
  const x = limit("x", bounds.width);
  const y = limit("y", bounds.height);
  return {
    ...markup,
    points: markup.points.map((point) => ({ x: point.x + x, y: point.y + y })),
  };
}
