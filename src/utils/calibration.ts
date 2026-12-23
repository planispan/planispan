import type {
  Calibration,
  CalibrationReferenceKey,
  Measurement,
  PageCalibration,
  PageState,
  Point,
} from "../types/domain";
import {
  calibrationPointTolerance,
  isAlignedXyReference,
  isValidPageCalibration,
} from "./geometry";

export function isValidCalibrationForAuthoring(calibration: PageCalibration): boolean {
  return (
    isValidPageCalibration(calibration) &&
    (calibration.mode === "uniform" ||
      (isAlignedXyReference(calibration.xReference.start, calibration.xReference.end, "x") &&
        isAlignedXyReference(calibration.yReference.start, calibration.yReference.end, "y")))
  );
}

/** `previous` is the scale before the edit. */
export function isValidCalibrationReferenceEdit(
  calibration: PageCalibration,
  reference: CalibrationReferenceKey,
  previous: PageCalibration | null,
): boolean {
  const selected = getCalibrationReference(calibration, reference);
  if (!selected || !isValidPageCalibration(calibration)) return false;
  if (reference === "uniform" || isAlignedXyReference(selected.start, selected.end, reference))
    return true;
  // Older projects can hold slanted X/Y references; moving one keeps it as it was.
  const before = previous && getCalibrationReference(previous, reference);
  return Boolean(before && isReferenceMove(before, [selected.start, selected.end]));
}

/** Whether `points` only shift the reference: same length and direction, so the scale is the same. */
export function isReferenceMove(
  reference: Pick<Calibration, "start" | "end">,
  points: readonly [Point, Point],
): boolean {
  const [start, end] = points;
  const tolerance =
    calibrationPointTolerance(reference.start, reference.end) +
    calibrationPointTolerance(start, end);
  return (["x", "y"] as const).every(
    (axis) =>
      Math.abs(end[axis] - start[axis] - (reference.end[axis] - reference.start[axis])) <=
      tolerance,
  );
}

export function findPageCalibration(
  page: Pick<PageState, "calibrations">,
  calibrationId: string | null,
): PageCalibration | null {
  if (!calibrationId) return null;
  return page.calibrations.find((calibration) => calibration.id === calibrationId) ?? null;
}

export function getActiveCalibration(page: PageState): PageCalibration | null {
  return findPageCalibration(page, page.activeCalibrationId);
}

export function defaultCalibrationName(page: Pick<PageState, "nextCalibrationNumber">): string {
  return `Scale ${page.nextCalibrationNumber}`;
}

export function getMeasurementCalibration(
  page: Pick<PageState, "calibrations">,
  measurement: Pick<Measurement, "calibrationId">,
): PageCalibration | null {
  return findPageCalibration(page, measurement.calibrationId);
}

/**
 * A revision cloud is markup unless the project measures clouds and the cloud has a scale to
 * measure with. Every other measurement type is unaffected by the setting.
 */
export function isCloudMeasured(
  measurement: Pick<Measurement, "type">,
  calibration: PageCalibration | null,
  measureClouds: boolean,
): boolean {
  return measurement.type === "cloud" && measureClouds && calibration !== null;
}

/**
 * The scale a measurement is measured with: null for a cloud that is not measured (setting off or
 * no scale), so every derivation treats it as having no measures.
 */
export function getMeasuringCalibration(
  page: Pick<PageState, "calibrations">,
  measurement: Pick<Measurement, "type" | "calibrationId">,
  measureClouds: boolean,
): PageCalibration | null {
  const calibration = getMeasurementCalibration(page, measurement);
  if (measurement.type !== "cloud") return calibration;
  return isCloudMeasured(measurement, calibration, measureClouds) ? calibration : null;
}

export function getCalibrationReference(
  calibration: PageCalibration,
  reference: CalibrationReferenceKey,
): Calibration | null {
  if (calibration.mode === "uniform") {
    return reference === "uniform" ? calibration : null;
  }
  if (reference === "x") return calibration.xReference;
  if (reference === "y") return calibration.yReference;
  return null;
}

export function replaceCalibrationReferencePoints(
  calibration: PageCalibration,
  reference: CalibrationReferenceKey,
  points: readonly [Point, Point],
): PageCalibration | null {
  const [start, end] = points;
  const nextPoints = { start: { ...start }, end: { ...end } };
  if (calibration.mode === "uniform") {
    return reference === "uniform" ? { ...calibration, ...nextPoints } : null;
  }
  if (reference === "x") {
    return {
      ...calibration,
      xReference: { ...calibration.xReference, ...nextPoints },
    };
  }
  if (reference === "y") {
    return {
      ...calibration,
      yReference: { ...calibration.yReference, ...nextPoints },
    };
  }
  return null;
}
