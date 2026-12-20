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
const HEX_COLOR_INPUT = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Canonical lowercase `#rrggbb` check used by persistence V21 and reducers. */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_LOWER.test(value);
}

/** Parses `#rgb`, `#rrggbb`, `rgb`, or `rrggbb` into canonical lowercase `#rrggbb`, or null. */
export function normalizeHexColor(value: string): string | null {
  const match = HEX_COLOR_INPUT.exec(value.trim());
  if (!match) return null;
  const digits = match[1]!.toLowerCase();
  return digits.length === 3
    ? `#${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`
    : `#${digits}`;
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

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HsvColor {
  /** 0..360 */
  h: number;
  /** 0..1 */
  s: number;
  /** 0..1 */
  v: number;
}

export interface HslColor {
  /** 0..360 */
  h: number;
  /** 0..100 */
  s: number;
  /** 0..100 */
  l: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const byte = (channel: number) =>
    Math.round(clamp(channel, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

export function rgbToHsv({ r, g, b }: RgbColor): HsvColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;
  return {
    h,
    s: max === 0 ? 0 : delta / max,
    v: max,
  };
}

export function hsvToRgb({ h, s, v }: HsvColor): RgbColor {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const val = clamp(v, 0, 1);
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let rn: number;
  let gn: number;
  let bn: number;
  if (hue < 60) [rn, gn, bn] = [c, x, 0];
  else if (hue < 120) [rn, gn, bn] = [x, c, 0];
  else if (hue < 180) [rn, gn, bn] = [0, c, x];
  else if (hue < 240) [rn, gn, bn] = [0, x, c];
  else if (hue < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (delta > 0) {
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;
  return {
    h: Math.round(h) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 100) / 100;
  const lig = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let rn: number;
  let gn: number;
  let bn: number;
  if (hue < 60) [rn, gn, bn] = [c, x, 0];
  else if (hue < 120) [rn, gn, bn] = [x, c, 0];
  else if (hue < 180) [rn, gn, bn] = [0, c, x];
  else if (hue < 240) [rn, gn, bn] = [0, x, c];
  else if (hue < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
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
  return `${Math.round(clamp(opacity, 0, 1) * 100)}%`;
}

export function strokeStyleLabel(style: MeasurementStrokeStyle): string {
  if (style === "dashed") return "Dashed";
  if (style === "dotted") return "Dotted";
  return "Solid";
}
