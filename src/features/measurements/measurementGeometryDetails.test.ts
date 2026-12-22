import { describe, expect, it } from "vitest";
import type {
  ClassificationCatalog,
  ClassificationValueRates,
  Measurement,
  PageCalibration,
  Point,
} from "../../types/domain";
import {
  computeGeometryBreakdown,
  computeMeasurementDerivedEntries,
} from "./measurementGeometryDetails";

/** 100 mm per page unit horizontally; 200 mm vertically in the X/Y variant. */
const xReference = { start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, referenceDistanceMm: 1000 };
const uniform: PageCalibration = { id: "s", name: "S", mode: "uniform", ...xReference };
const xy: PageCalibration = {
  id: "s",
  name: "S",
  mode: "xy",
  xReference,
  yReference: { start: { x: 0, y: 0 }, end: { x: 0, y: 10 }, referenceDistanceMm: 2000 },
};

const square = (size: number, at = 0): Point[] => [
  { x: at, y: at },
  { x: at + size, y: at },
  { x: at + size, y: at + size },
  { x: at, y: at + size },
];

function measurement(
  type: Measurement["type"],
  points: Point[],
  extra: Partial<Measurement> = {},
): Measurement {
  return {
    id: "m",
    name: "M",
    type,
    points,
    calibrationId: "s",
    classificationValueIds: ["v"],
    visible: true,
    ...extra,
  } as Measurement;
}

describe("computeGeometryBreakdown", () => {
  it("scales each axis separately under an X/Y calibration", () => {
    const result = computeGeometryBreakdown(
      measurement("line", [
        { x: 30, y: 40 },
        { x: 0, y: 0 },
      ]),
      xy,
    );
    expect(result.line).toMatchObject({ dxMm: 3000, dyMm: 8000 });
    expect(result.line!.angleDeg).toBeCloseTo(69.444, 3);
    expect(result.boundsMm).toEqual({ widthMm: 3000, heightMm: 8000 });
    expect(result.segments[0]!.lengthMm).toBeCloseTo(Math.sqrt(73_000_000), 6);
  });

  it.each([
    ["polygon", [3000, 4000, 5000]],
    ["polyline", [3000, 4000]],
  ] as const)("measures the sides of a %s, closing only closed shapes", (type, lengths) => {
    const points = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 40 },
    ];
    const result = computeGeometryBreakdown(measurement(type, points), uniform);
    expect(result.segments.map((segment) => segment.lengthMm)).toEqual(lengths);
    expect(result.longestMm).toBe(lengths.at(-1));
    expect(result.shortestMm).toBe(3000);
  });

  it("separates gross, cutout and net area", () => {
    const result = computeGeometryBreakdown(
      measurement("polygon", square(20), {
        cutouts: [{ type: "polygon", points: square(5, 2) }],
      } as Partial<Measurement>),
      uniform,
    );
    expect(result.cutoutSummary).toEqual({
      grossAreaMm2: 4_000_000,
      cutoutAreaMm2: 250_000,
      netAreaMm2: 3_750_000,
      cutoutPercent: 6.25,
      outerPerimeterMm: 8000,
      cutoutsPerimeterMm: 2000,
    });
  });

  it.each([
    ["without a scale", measurement("polygon", square(20)), null],
    ["for a count", measurement("count", square(20)), uniform],
    ["with a single point", measurement("polyline", [{ x: 1, y: 1 }]), uniform],
  ])("reports no geometry %s", (_, target, calibration) => {
    expect(computeGeometryBreakdown(target, calibration)).toEqual({ segments: [] });
  });
});

describe("computeMeasurementDerivedEntries", () => {
  const catalog: ClassificationCatalog = {
    dimensions: [
      {
        id: "d",
        name: "Trade",
        archived: false,
        values: [
          { id: "v", name: "Wall", archived: false },
          { id: "other", name: "Other", archived: false },
        ],
      },
    ],
  };
  // 2 m × 2 m: 4 m² of area and 8 m of perimeter.
  const room = measurement("polygon", square(20));
  const entry = (rates: Omit<ClassificationValueRates, "valueId">, calibration = uniform) =>
    computeMeasurementDerivedEntries(room, calibration, catalog, [{ valueId: "v", ...rates }])[0]!;

  it("derives a wall area from the perimeter and prices the measured area", () => {
    expect(
      entry({
        derivation: { source: "perimeter", factorMm: 3000 },
        price: { amount: 10, basis: "area", unit: "m²" },
      }),
    ).toMatchObject({ derivedAreaMm2: 24_000_000, derivedVolumeMm3: null, estimatedCost: 40 });
  });

  it("derives a volume from the area and prices it per cubic metre", () => {
    const result = entry({
      derivation: { source: "area", factorMm: 200 },
      price: { amount: 100, basis: "derived", unit: "m³" },
    });
    expect(result).toMatchObject({ derivedAreaMm2: null, derivedVolumeMm3: 800_000_000 });
    expect(result.estimatedCost).toBeCloseTo(80, 6);
  });

  it("prices land per acre", () => {
    const result = entry({
      derivation: null,
      price: { amount: 4046.8564224, basis: "area", unit: "ac" },
    });
    expect(result.estimatedCost).toBeCloseTo(4, 9);
  });

  it("leaves quantities and cost unknown without a scale", () => {
    expect(
      computeMeasurementDerivedEntries(room, null, catalog, [
        {
          valueId: "v",
          derivation: { source: "area", factorMm: 200 },
          price: { amount: 100, basis: "perimeter", unit: "m" },
        },
      ])[0],
    ).toMatchObject({ derivedAreaMm2: null, derivedVolumeMm3: null, estimatedCost: null });
  });

  it("lists only assigned values that have rates", () => {
    const rates = [{ valueId: "other", derivation: null, price: null }];
    expect(computeMeasurementDerivedEntries(room, uniform, catalog, rates)).toEqual([]);
  });
});
