import type {
  ClassificationCatalog,
  ClassificationDimension,
  Measurement,
  MeasurementStrokeStyle,
} from "../types/domain";
import {
  CLOUD_COLOR_PALETTE,
  CLOUD_FILL_OPACITY,
  DEFAULT_CLOUD_COLOR,
  hexToRgb,
} from "./cloudColors";

/** Default stroke color for non-cloud measurements when no custom or classification color applies. */
export const DEFAULT_MEASUREMENT_COLOR = "#258a88";

/** Default fill opacity (0-1) for closed non-cloud shapes (matches `#258a8810`). */
export const DEFAULT_MEASUREMENT_FILL_OPACITY = 0x10 / 255;

/** Default stroke style for all measurements. */
export const DEFAULT_MEASUREMENT_STROKE_STYLE: MeasurementStrokeStyle = "solid";

export const MEASUREMENT_STROKE_STYLES: readonly MeasurementStrokeStyle[] = [
  "solid",
  "dashed",
  "dotted",
] as const;

/** Quick swatches shown in the ColorPicker: default teal plus the 8 classic palette colors. */
export const MEASUREMENT_COLOR_PALETTE = [
  { value: DEFAULT_MEASUREMENT_COLOR, label: "Teal (default)" },
  ...CLOUD_COLOR_PALETTE,
] as const;

const HEX_COLOR_LOWER = /^#[0-9a-f]{6}$/;

/** Canonical lowercase `#rrggbb` check used by persistence V21 and reducers. */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_LOWER.test(value);
}

export function isValidFillOpacity(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function isMeasurementStrokeStyle(value: unknown): value is MeasurementStrokeStyle {
  return value === "solid" || value === "dashed" || value === "dotted";
}

/** Returns the screen-pixel dash pattern for a stroke style (undefined for solid). */
export function strokeDashPattern(
  style: MeasurementStrokeStyle | undefined,
): readonly [number, number] | undefined {
  if (style === "dashed") return [6, 4];
  if (style === "dotted") return [1.5, 4];
  return undefined;
}

/** Resolves the classification dimension used for auto-coloring, if configured and present. */
export function findAutoColorDimension(
  catalog: ClassificationCatalog | undefined,
  dimensionId: string | null | undefined,
): ClassificationDimension | null {
  if (!catalog || !dimensionId) return null;
  return catalog.dimensions.find((dimension) => dimension.id === dimensionId) ?? null;
}

/** Returns the auto-color hex assigned via the chosen classification dimension, or null. */
export function classificationColorForMeasurement(
  measurement: Pick<Measurement, "classificationValueIds">,
  dimension: ClassificationDimension | null | undefined,
): string | null {
  if (!dimension) return null;
  for (const valueId of measurement.classificationValueIds) {
    const match = dimension.values.find((value) => value.id === valueId);
    if (match && isHexColor(match.color)) return match.color;
  }
  return null;
}

export interface MeasurementColorOptions {
  autoColorDimension?: ClassificationDimension | null;
  defaultMeasurementColor?: string;
  defaultCloudColor?: string;
}

export type MeasurementColorSource = "custom" | "classification" | "default";

export function resolveMeasurementColorSource(
  measurement: Pick<Measurement, "type" | "color" | "classificationValueIds">,
  options?: MeasurementColorOptions,
): MeasurementColorSource {
  if (isHexColor(measurement.color)) return "custom";
  if (classificationColorForMeasurement(measurement, options?.autoColorDimension)) {
    return "classification";
  }
  return "default";
}

/** Resolves a measurement's effective `#rrggbb` color: custom > classification > type default. */
export function resolveMeasurementColor(
  measurement: Pick<Measurement, "type" | "color" | "classificationValueIds">,
  options?: MeasurementColorOptions,
): string {
  if (isHexColor(measurement.color)) return measurement.color;
  const fromClassification = classificationColorForMeasurement(
    measurement,
    options?.autoColorDimension,
  );
  if (fromClassification) return fromClassification;
  if (measurement.type === "cloud") {
    return isHexColor(options?.defaultCloudColor) ? options.defaultCloudColor : DEFAULT_CLOUD_COLOR;
  }
  return isHexColor(options?.defaultMeasurementColor)
    ? options.defaultMeasurementColor
    : DEFAULT_MEASUREMENT_COLOR;
}

/** Resolves the effective fill opacity (0-1) for a closed measurement. */
export function resolveMeasurementFillOpacity(
  measurement: Pick<Measurement, "type" | "fillOpacity">,
): number {
  if (isValidFillOpacity(measurement.fillOpacity)) return measurement.fillOpacity;
  return measurement.type === "cloud" ? CLOUD_FILL_OPACITY : DEFAULT_MEASUREMENT_FILL_OPACITY;
}

/** Resolves the effective stroke style for a measurement. */
export function resolveMeasurementStrokeStyle(
  measurement: Pick<Measurement, "strokeStyle">,
): MeasurementStrokeStyle {
  return isMeasurementStrokeStyle(measurement.strokeStyle)
    ? measurement.strokeStyle
    : DEFAULT_MEASUREMENT_STROKE_STYLE;
}

/** Collects unique custom colors used across a session's measurements and classification values. */
export function collectProjectColors(
  pages: Record<number, { measurements: readonly Pick<Measurement, "color">[] }>,
  catalog?: ClassificationCatalog,
): string[] {
  const seen = new Set<string>();
  for (const page of Object.values(pages)) {
    for (const measurement of page.measurements) {
      if (isHexColor(measurement.color)) seen.add(measurement.color);
    }
  }
  if (catalog) {
    for (const dimension of catalog.dimensions) {
      for (const value of dimension.values) {
        if (isHexColor(value.color)) seen.add(value.color);
      }
    }
  }
  return [...seen];
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linear = (channel: number) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2.1 contrast ratio against white PDF paper (`#ffffff`). */
export function contrastAgainstWhite(hex: string): number {
  const lum = relativeLuminance(hex);
  return 1.05 / (lum + 0.05);
}

export function formatFillOpacityPercent(opacity: number): string {
  return `${Math.round(Math.min(1, Math.max(0, opacity)) * 100)}%`;
}

export function strokeStyleLabel(style: MeasurementStrokeStyle): string {
  if (style === "dashed") return "Dashed";
  if (style === "dotted") return "Dotted";
  return "Solid";
}
