import { describe, expect, it } from "vitest";
import type { Measurement, MeasurementType } from "../types/domain";
import { filledBoxArea, measurementStackingOrder } from "./measurementStacking";

const box = (type: MeasurementType, size: number) =>
  ({
    type,
    points: [
      { x: 0, y: 0 },
      { x: size, y: 0 },
      { x: size, y: size },
    ],
  }) as Measurement;

describe("measurementStackingOrder", () => {
  it("puts larger areas under smaller ones and lines over them, keeping ties as they were", () => {
    const measurements = [
      box("line", 500),
      box("polygon", 10),
      box("polygon", 100),
      box("polygon", 10),
      box("count", 5),
    ];
    expect(measurementStackingOrder(measurements)).toEqual([2, 1, 3, 0, 4]);
  });

  it("gives an area only to shapes with an inside", () => {
    expect(filledBoxArea(box("polygon", 10))).toBe(100);
    expect(filledBoxArea(box("polyline", 10))).toBe(0);
    expect(filledBoxArea(box("cloud", 10))).toBeGreaterThan(100);
  });
});
