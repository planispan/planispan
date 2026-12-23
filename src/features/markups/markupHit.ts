import type { Markup, Point } from "../../types/domain";
import { nearestPointOnSegment } from "../viewer/snapping";
import {
  boxBetween,
  calloutLeader,
  markupBox,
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

/** "edge" for a press that can only mean this markup; "inside" for the open area of a highlight. */
export function hitMarkup(
  markup: Markup,
  point: Point,
  tolerance: number,
): "edge" | "inside" | null {
  const [first, second] = markup.points;
  if (markup.type === "arrow")
    return nearSegment(point, first!, second!, tolerance + markup.size * 0.2) ? "edge" : null;
  const box = markupBox(markup, measureMarkupText);
  if (insideBox(point, box, tolerance)) {
    if (markup.type !== "highlight") return "edge";
    const inner = {
      x: box.x + tolerance,
      y: box.y + tolerance,
      width: box.width - 2 * tolerance,
      height: box.height - 2 * tolerance,
    };
    return inner.width > 0 && inner.height > 0 && insideBox(point, inner, 0) ? "inside" : "edge";
  }
  if (markup.type !== "callout") return null;
  const leader = calloutLeader(markup, box);
  return leader && nearSegment(point, leader.shaft[0], leader.head[0], tolerance) ? "edge" : null;
}

/** The points a selected markup can be reshaped by. */
export function markupHandles(markup: Markup): Point[] {
  const [first, second] = markup.points;
  if (markup.type === "arrow") return [first!, second!];
  if (markup.type === "callout") return [first!];
  if (markup.type !== "highlight") return [];
  const { x, y, width, height } = boxBetween(first!, second!);
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

/** The markup with handle `index` at `point`. */
export function reshapeMarkup(markup: Markup, index: number, point: Point): Markup {
  if (markup.type === "highlight") {
    const opposite = markupHandles(markup)[(index + 2) % 4]!;
    return { ...markup, points: [opposite, point] };
  }
  return { ...markup, points: markup.points.map((old, at) => (at === index ? point : old)) };
}
