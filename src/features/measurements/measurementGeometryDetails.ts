import type {
  ClassificationCatalog,
  ClassificationValuePrice,
  ClassificationValueRates,
  LinearUnit,
  Measurement,
  PageCalibration,
  Point,
} from "../../types/domain";
import { isValidPrice, ratesAdjustmentMultiplier, ratesByValueId } from "../../utils/classificationRates";
import {
  calibrationScaleX,
  calibrationScaleY,
  cutoutResultsMm,
  isAreaMeasurement,
  measurementResultsMm,
} from "../../utils/geometry";
import {
  fromCubicMillimetres,
  fromMillimetres,
  fromSquareMillimetres,
  fromSquareMillimetresToAcres,
} from "../../utils/units";

export interface SegmentMetric {
  index: number;
  lengthMm: number;
  dxMm: number;
  dyMm: number;
}

export interface GeometryBreakdown {
  /** Line-only ΔX, ΔY, and angle (0–90°). */
  line?: {
    dxMm: number;
    dyMm: number;
    angleDeg: number;
  };
  /** Bounding box dimensions in mm (calibrated). */
  boundsMm?: {
    widthMm: number;
    heightMm: number;
  };
  /** Individual segments for lines, polylines, and polygons. */
  segments: SegmentMetric[];
  longestMm?: number;
  shortestMm?: number;
  averageMm?: number;
  /** Area cutout summary when cutouts are present. */
  cutoutSummary?: {
    grossAreaMm2: number;
    cutoutAreaMm2: number;
    netAreaMm2: number;
    cutoutPercent: number;
    outerPerimeterMm: number;
    cutoutsPerimeterMm: number;
  };
}

function scaledDelta(a: Point, b: Point, calibration: PageCalibration): { dxMm: number; dyMm: number } {
  const sx = calibrationScaleX(calibration);
  const sy = calibration.mode === "xy" ? calibrationScaleY(calibration) : sx;
  return {
    dxMm: Math.abs(b.x - a.x) * sx,
    dyMm: Math.abs(b.y - a.y) * sy,
  };
}

export function computeGeometryBreakdown(
  measurement: Measurement,
  calibration: PageCalibration | null,
): GeometryBreakdown {
  if (!calibration || measurement.type === "count" || measurement.points.length < 2) {
    return { segments: [] };
  }

  const sx = calibrationScaleX(calibration);
  const sy = calibration.mode === "xy" ? calibrationScaleY(calibration) : sx;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of measurement.points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  const boundsMm = {
    widthMm: Math.max(0, (maxX - minX) * sx),
    heightMm: Math.max(0, (maxY - minY) * sy),
  };

  if (measurement.type === "line") {
    const { dxMm, dyMm } = scaledDelta(measurement.points[0]!, measurement.points[1]!, calibration);
    const angleDeg = (Math.atan2(dyMm, dxMm) * 180) / Math.PI;
    return {
      line: { dxMm, dyMm, angleDeg },
      boundsMm,
      segments: [{ index: 0, lengthMm: Math.hypot(dxMm, dyMm), dxMm, dyMm }],
    };
  }

  const segments: SegmentMetric[] = [];
  if (measurement.type === "polyline" || measurement.type === "polygon") {
    const count =
      measurement.type === "polygon" ? measurement.points.length : measurement.points.length - 1;
    for (let index = 0; index < count; index += 1) {
      const a = measurement.points[index]!;
      const b = measurement.points[(index + 1) % measurement.points.length]!;
      const { dxMm, dyMm } = scaledDelta(a, b, calibration);
      segments.push({ index, lengthMm: Math.hypot(dxMm, dyMm), dxMm, dyMm });
    }
  }

  const lengths = segments.map((s) => s.lengthMm);
  const longestMm = lengths.length ? Math.max(...lengths) : undefined;
  const shortestMm = lengths.length ? Math.min(...lengths) : undefined;
  const averageMm = lengths.length
    ? lengths.reduce((sum, len) => sum + len, 0) / lengths.length
    : undefined;

  let cutoutSummary: GeometryBreakdown["cutoutSummary"];
  if (isAreaMeasurement(measurement) && measurement.cutouts?.length) {
    const outerOnly: Measurement = { ...measurement, cutouts: undefined };
    const outerRes = measurementResultsMm(outerOnly, calibration);
    const netRes = measurementResultsMm(measurement, calibration);
    let cutoutAreaMm2 = 0;
    let cutoutsPerimeterMm = 0;
    for (const cutout of measurement.cutouts) {
      const cr = cutoutResultsMm(cutout, calibration);
      cutoutAreaMm2 += cr.areaMm2;
      cutoutsPerimeterMm += cr.perimeterMm;
    }
    const grossAreaMm2 = outerRes.areaMm2 ?? 0;
    const netAreaMm2 = netRes.areaMm2 ?? Math.max(0, grossAreaMm2 - cutoutAreaMm2);
    const cutoutPercent = grossAreaMm2 > 0 ? Math.min(100, (cutoutAreaMm2 / grossAreaMm2) * 100) : 0;
    cutoutSummary = {
      grossAreaMm2,
      cutoutAreaMm2,
      netAreaMm2,
      cutoutPercent,
      outerPerimeterMm: outerRes.perimeterMm ?? 0,
      cutoutsPerimeterMm,
    };
  }

  return {
    boundsMm,
    segments,
    longestMm,
    shortestMm,
    averageMm,
    cutoutSummary,
  };
}

export interface IndividualDerivedEntry {
  dimensionName: string;
  valueName: string;
  valueId: string;
  derivationSource: "length" | "perimeter" | "area" | null;
  derivationFactorMm: number | null;
  derivedAreaMm2: number | null;
  derivedVolumeMm3: number | null;
  wastePercent?: number;
  slopeFactor?: number;
  estimatedCost: number | null;
  priceAmount: number | null;
  priceUnit: ClassificationValuePrice["unit"] | null;
}

function toPriceUnit(value: number, unit: ClassificationValuePrice["unit"]): number {
  if (unit === "each") return value;
  if (unit === "ac") return fromSquareMillimetresToAcres(value);
  const power = unit.endsWith("²") ? 2 : unit.endsWith("³") ? 3 : 1;
  const linear = (power === 1 ? unit : unit.slice(0, -1)) as LinearUnit;
  return (
    power === 1 ? fromMillimetres : power === 2 ? fromSquareMillimetres : fromCubicMillimetres
  )(value, linear);
}

/** Computes this single measurement's contribution for every assigned classification value with rates. */
export function computeMeasurementDerivedEntries(
  measurement: Measurement,
  calibration: PageCalibration | null,
  catalog: ClassificationCatalog,
  rates: readonly ClassificationValueRates[] | undefined,
): IndividualDerivedEntry[] {
  if (!rates?.length || measurement.classificationValueIds.length === 0) return [];
  const byId = ratesByValueId(rates);
  const results =
    measurement.type === "count"
      ? { lengthMm: null, perimeterMm: null, areaMm2: null }
      : calibration
        ? measurementResultsMm(measurement, calibration)
        : { lengthMm: null, perimeterMm: null, areaMm2: null };
  const countVal = measurement.type === "count" ? measurement.points.length : null;

  const entries: IndividualDerivedEntry[] = [];
  for (const dimension of catalog.dimensions) {
    for (const value of dimension.values) {
      if (!measurement.classificationValueIds.includes(value.id)) continue;
      const valueRates = byId.get(value.id);
      if (!valueRates) continue;

      const multiplier = ratesAdjustmentMultiplier(valueRates);
      let derivedAreaMm2: number | null = null;
      let derivedVolumeMm3: number | null = null;
      let derivedRaw: number | null = null;
      if (valueRates.derivation) {
        const source = valueRates.derivation.source;
        const base =
          source === "length"
            ? results.lengthMm
            : source === "perimeter"
              ? results.perimeterMm
              : results.areaMm2;
        if (base !== null && Number.isFinite(base)) {
          const val = valueRates.derivation.factorMm * base * multiplier;
          if (Number.isFinite(val)) {
            derivedRaw = val;
            if (source === "area") derivedVolumeMm3 = val;
            else derivedAreaMm2 = val;
          }
        }
      }

      let estimatedCost: number | null = null;
      if (valueRates.price && isValidPrice(valueRates.price, valueRates.derivation)) {
        const basis = valueRates.price.basis;
        const base =
          basis === "derived"
            ? derivedRaw
            : basis === "count"
              ? countVal
              : basis === "length"
                ? results.lengthMm
                : basis === "perimeter"
                  ? results.perimeterMm
                  : results.areaMm2;
        if (base !== null && Number.isFinite(base)) {
          const adjusted = basis === "derived" ? base : base * multiplier;
          const cost = valueRates.price.amount * toPriceUnit(adjusted, valueRates.price.unit);
          if (Number.isFinite(cost)) estimatedCost = cost;
        }
      }

      entries.push({
        dimensionName: dimension.name,
        valueName: value.name,
        valueId: value.id,
        derivationSource: valueRates.derivation?.source ?? null,
        derivationFactorMm: valueRates.derivation?.factorMm ?? null,
        derivedAreaMm2,
        derivedVolumeMm3,
        wastePercent: valueRates.wastePercent,
        slopeFactor: valueRates.slopeFactor,
        estimatedCost,
        priceAmount: valueRates.price?.amount ?? null,
        priceUnit: valueRates.price?.unit ?? null,
      });
    }
  }
  return entries;
}
