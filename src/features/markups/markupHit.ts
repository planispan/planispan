import type { Markup, Point } from "../../types/domain";
import { nearestPointOnSegment } from "../viewer/snapping";
import {
  calloutLeader,
  markupBox,
  MAX_MARKUP_SIZE,
  MIN_MARKUP_SIZE,
  type Box,
  type MeasureText,
} from "../../utils/markups";

const MARKUP_FONT = "Helvetica, Arial, sans-serif";
let context: CanvasRenderingContext2D | null | undefined;

export const markupFontFamily = MARKUP_FONT;

/** Text width in page points. Measured at a fixed size, so it is the same at every zoom. */
export const measureMarkupText: MeasureText = (line, size, bold) => {
  context ??= document.createElement("canvas").getContext("2d");
  if (!context) return line.length * size * 0.55;
  context.font = `${bold ? "bold " : ""}100px ${MARKUP_FONT}`;
  return (context.measureText(line).width * size) / 100;
};

function insideBox(point: Point, box: Box, margin: number): boolean {
  return (
    point.x >= box.x - margin &&
    point.x <= box.x + box.width + margin &&
    point.y >= box.y - margin &&
    point.y <= box.y + box.height + margin
  );
}

function nearSegment(point: Point, start: Point, end: Point, tolerance: number): boolean {
  const nearest = nearestPointOnSegment(point, start, end);
  return Math.hypot(point.x - nearest.x, point.y - nearest.y) <= tolerance;
}

/**
 * What a press on a markup takes: its "body", the "leader" of a callout, or the open "inside" of a
 * highlight, which gives way to anything smaller under it.
 */
export function hitMarkup(
  markup: Markup,
  point: Point,
  tolerance: number,
): "body" | "leader" | "inside" | null {
  const [first, second] = markup.points;
  if (markup.type === "arrow")
    return nearSegment(point, first!, second!, tolerance + markup.size * 0.2) ? "body" : null;
  const box = markupBox(markup, measureMarkupText);
  if (insideBox(point, box, tolerance)) {
    if (markup.type !== "highlight") return "body";
    return box.width > 2 * tolerance &&
      box.height > 2 * tolerance &&
      insideBox(point, box, -tolerance)
      ? "inside"
      : "body";
  }
  if (markup.type !== "callout") return null;
  const leader = calloutLeader(markup, box);
  return leader && nearSegment(point, leader.shaft[0], leader.head[0], tolerance) ? "leader" : null;
}

export interface MarkupHandle {
  at: Point;
  /** Changes the size of the text; the others move a point. */
  scales?: true;
  /** The diagonal of a corner; the ends of a line move freely. */
  cursor: "nwse" | "nesw" | "point";
}

/** The handles of a selected markup, `margin` page points outside of its box. */
export function markupHandles(markup: Markup, margin = 0): MarkupHandle[] {
  const [first, second] = markup.points;
  if (markup.type === "arrow")
    return [
      { at: first!, cursor: "point" },
      { at: second!, cursor: "point" },
    ];
  const { x, y, width, height } = markupBox(markup, measureMarkupText);
  if (markup.type === "highlight")
    return [
      { at: { x, y }, cursor: "nwse" },
      { at: { x: x + width, y }, cursor: "nesw" },
      { at: { x: x + width, y: y + height }, cursor: "nwse" },
      { at: { x, y: y + height }, cursor: "nesw" },
    ];
  const corner = { x: x + width + margin, y: y + height + margin };
  return [
    ...(markup.type === "callout" ? [{ at: first!, cursor: "point" } as const] : []),
    { at: corner, cursor: "nwse", scales: true },
  ];
}

/** The handle within reach of a press. A small text can still be taken by its middle. */
export function findMarkupHandle(
  markup: Markup,
  point: Point,
  tolerance: number,
  margin: number,
): number | null {
  const index = markupHandles(markup, margin).findIndex(
    ({ at, scales }) =>
      Math.hypot(at.x - point.x, at.y - point.y) <= tolerance &&
      !(scales && insideBox(point, markupBox(markup, measureMarkupText), 0)),
  );
  return index < 0 ? null : index;
}

/** The markup with its handle dragged from one point to another. */
export function reshapeMarkup(markup: Markup, index: number, from: Point, to: Point): Markup {
  const handle = markupHandles(markup)[index]!;
  if (handle.scales) {
    // Along the diagonal of the box, from the point that stays: its corner, or a stamp's center.
    const fixed =
      markup.type === "stamp" ? markup.points[0]! : markup.points[markup.points.length - 1]!;
    const diagonal = { x: from.x - fixed.x, y: from.y - fixed.y };
    const length = diagonal.x ** 2 + diagonal.y ** 2;
    const reached = (to.x - fixed.x) * diagonal.x + (to.y - fixed.y) * diagonal.y;
    const size = length ? (markup.size * reached) / length : markup.size;
    const rounded = size >= 10 ? Math.round(size) : Math.round(size * 4) / 4;
    return { ...markup, size: Math.min(Math.max(rounded, MIN_MARKUP_SIZE), MAX_MARKUP_SIZE) };
  }
  if (markup.type === "highlight")
    return { ...markup, points: [markupHandles(markup)[(index + 2) % 4]!.at, to] };
  return { ...markup, points: markup.points.map((old, at) => (at === index ? to : old)) };
}
