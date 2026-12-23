import type { Point, Tool, ViewTransform } from "../../types/domain";
import { clampViewerZoom, zoomViewAtPoint } from "../../utils/coordinates";

/**
 * Hand and Space use the primary button; the middle button always invokes the
 * same transient-pan path, whatever drawing tool is currently active.
 */
export function startsViewerPan(tool: Tool, spacePan: boolean, button: number): boolean {
  return button === 1 || (button === 0 && (tool === "hand" || spacePan));
}

export function touchPointsMetrics(
  first: Point,
  second: Point,
): { midpoint: Point; distance: number } {
  return {
    midpoint: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  };
}

/**
 * Computes the view transform for a two-finger pinch: zooms around the initial
 * midpoint by the finger-distance ratio and follows midpoint translation.
 */
export function pinchZoomTransform(
  startTransform: ViewTransform,
  startMidpoint: Point,
  startDistance: number,
  currentMidpoint: Point,
  currentDistance: number,
): ViewTransform {
  const ratio = startDistance > 0 && currentDistance > 0 ? currentDistance / startDistance : 1;
  const zoomed = zoomViewAtPoint(startTransform, startMidpoint, startTransform.zoom * ratio);
  return {
    ...zoomed,
    panX: zoomed.panX + (currentMidpoint.x - startMidpoint.x),
    panY: zoomed.panY + (currentMidpoint.y - startMidpoint.y),
  };
}

/** Room left around revealed points, clear of the floating toolbars. */
const REVEAL_MARGIN_PX = 72;

/**
 * The view that shows all the points: the current one, as null, when they are already in sight,
 * otherwise centered on them, zoomed out only as much as they need.
 */
export function revealTransform(
  transform: ViewTransform,
  points: readonly Point[],
  size: { width: number; height: number },
): ViewTransform | null {
  if (points.length === 0 || size.width <= 0 || size.height <= 0) return null;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const { zoom, panX, panY } = transform;
  if (
    left * zoom + panX >= 0 &&
    right * zoom + panX <= size.width &&
    top * zoom + panY >= 0 &&
    bottom * zoom + panY <= size.height
  )
    return null;
  const marginX = Math.min(REVEAL_MARGIN_PX, size.width / 4);
  const marginY = Math.min(REVEAL_MARGIN_PX, size.height / 4);
  const next = clampViewerZoom(
    Math.min(
      zoom,
      (size.width - marginX * 2) / Math.max(right - left, Number.EPSILON),
      (size.height - marginY * 2) / Math.max(bottom - top, Number.EPSILON),
    ),
  );
  return {
    zoom: next,
    panX: size.width / 2 - ((left + right) / 2) * next,
    panY: size.height / 2 - ((top + bottom) / 2) * next,
  };
}

const WHEEL_LINE_PX = 32;
const WHEEL_FALLBACK_PAGE_PX = 800;

/**
 * Converts wheel deltas from lines or pages into pixels so both pan and zoom
 * feel consistent across browsers and mouse wheels.
 */
export function normalizeWheelDelta(
  event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode">,
  pageHeightPx: number,
): { deltaX: number; deltaY: number } {
  const unit =
    event.deltaMode === 1
      ? WHEEL_LINE_PX
      : event.deltaMode === 2
        ? pageHeightPx > 0
          ? pageHeightPx
          : WHEEL_FALLBACK_PAGE_PX
        : 1;
  return {
    deltaX: event.deltaX * unit,
    deltaY: event.deltaY * unit,
  };
}

/**
 * Geometry and selection use primary-button clicks only. This keeps auxiliary
 * mouse buttons from becoming drawing input after a navigation gesture.
 */
export function isPrimaryViewerClick(button: number): boolean {
  return button === 0;
}
