import type { Measurement } from "../types/domain";
import { measurementPathSpecs } from "./geometry";
import { measurementOutlineBounds } from "./quickShapesOutline";

/** Area of the box around a shape that fills its inside; 0 for lines, paths and counts. */
export function filledBoxArea({ type, points }: Pick<Measurement, "type" | "points">): number {
  if (!measurementPathSpecs[type].closed) return 0;
  const { minX, minY, maxX, maxY } = measurementOutlineBounds(type, points);
  return Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
}

/**
 * The positions of the measurements from the bottom to the top of the drawing: larger areas under
 * smaller ones, and lines and counts over every area, so each one can be seen and selected. Those
 * of the same size keep their order.
 */
export function measurementStackingOrder(measurements: readonly Measurement[]): number[] {
  const areas = measurements.map(filledBoxArea);
  return areas.map((_, index) => index).sort((a, b) => areas[b]! - areas[a]! || a - b);
}
