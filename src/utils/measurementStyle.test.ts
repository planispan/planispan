import {
  hslToRgb,
  hsvToRgb,
  normalizeHexColor,
  rgbToHex,
  rgbToHsl,
  rgbToHsv,
} from "./colorConversion";
import { describe, expect, it } from "vitest";
import type { ClassificationCatalog, Measurement } from "../types/domain";
import {
  collectProjectColors,
  contrastAgainstWhite,
  DEFAULT_MEASUREMENT_COLOR,
  DEFAULT_MEASUREMENT_FILL_OPACITY,
  isHexColor,
  isMeasurementStrokeStyle,
  isValidFillOpacity,
  resolveMeasurementColor,
  resolveMeasurementColorSource,
  resolveMeasurementFillOpacity,
  resolveMeasurementStrokeStyle,
  strokeDashPattern,
} from "./measurementStyle";

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [
        { id: "elec", name: "Electrical", archived: false, color: "#e6b800" },
        { id: "plumb", name: "Plumbing", archived: false },
      ],
    },
  ],
};

const baseLine: Measurement = {
  id: "line-1",
  name: "Line 1",
  type: "line",
  calibrationId: "cal-1",
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ],
  classificationValueIds: [],
  visible: true,
};

describe("measurementStyle validation helpers", () => {
  it("validates lowercase #rrggbb hex colors strictly and normalizes user input", () => {
    expect(isHexColor("#258a88")).toBe(true);
    expect(isHexColor("#258A88")).toBe(false);
    expect(isHexColor("#fff")).toBe(false);
    expect(isHexColor("258a88")).toBe(false);
    expect(normalizeHexColor("#F0A")).toBe("#ff00aa");
    expect(normalizeHexColor(" 2465C7 ")).toBe("#2465c7");
    expect(normalizeHexColor("#12345")).toBeNull();
  });

  it("validates fill opacity and stroke style", () => {
    expect(isValidFillOpacity(0)).toBe(true);
    expect(isValidFillOpacity(0.5)).toBe(true);
    expect(isValidFillOpacity(1)).toBe(true);
    expect(isValidFillOpacity(-0.01)).toBe(false);
    expect(isValidFillOpacity(1.01)).toBe(false);
    expect(isValidFillOpacity(Number.NaN)).toBe(false);

    expect(isMeasurementStrokeStyle("solid")).toBe(true);
    expect(isMeasurementStrokeStyle("dashed")).toBe(true);
    expect(isMeasurementStrokeStyle("dotted")).toBe(true);
    expect(isMeasurementStrokeStyle("double")).toBe(false);
    expect(strokeDashPattern("solid")).toBeUndefined();
    expect(strokeDashPattern("dashed")).toEqual([6, 4]);
    expect(strokeDashPattern("dotted")).toEqual([1.5, 4]);
  });
});

describe("measurementStyle resolution", () => {
  it("prioritizes custom color over classification auto-color over type defaults", () => {
    const dimension = catalog.dimensions[0]!;
    expect(resolveMeasurementColor(baseLine)).toBe(DEFAULT_MEASUREMENT_COLOR);
    expect(resolveMeasurementColorSource(baseLine, { autoColorDimension: dimension })).toBe(
      "default",
    );

    const classified = { ...baseLine, classificationValueIds: ["elec"] };
    expect(resolveMeasurementColor(classified, { autoColorDimension: dimension })).toBe("#e6b800");
    expect(resolveMeasurementColorSource(classified, { autoColorDimension: dimension })).toBe(
      "classification",
    );

    const custom = { ...classified, color: "#112233" };
    expect(resolveMeasurementColor(custom, { autoColorDimension: dimension })).toBe("#112233");
    expect(resolveMeasurementColorSource(custom, { autoColorDimension: dimension })).toBe("custom");

    const cloud = { ...baseLine, type: "cloud" as const, calibrationId: null };
    expect(resolveMeasurementColor(cloud, { defaultCloudColor: "#aa1122" })).toBe("#aa1122");
    expect(resolveMeasurementColor(baseLine, { defaultMeasurementColor: "#334455" })).toBe(
      "#334455",
    );
  });

  it("resolves default fill opacity, stroke style, and unique project colors", () => {
    expect(resolveMeasurementFillOpacity(baseLine)).toBeCloseTo(DEFAULT_MEASUREMENT_FILL_OPACITY);
    expect(resolveMeasurementFillOpacity({ type: "polygon", fillOpacity: 0.4 })).toBe(0.4);
    expect(resolveMeasurementFillOpacity({ type: "cloud" })).toBe(0.08);
    expect(resolveMeasurementStrokeStyle(baseLine)).toBe("solid");
    expect(resolveMeasurementStrokeStyle({ strokeStyle: "dotted" })).toBe("dotted");

    expect(
      collectProjectColors(
        {
          1: {
            measurements: [
              { color: "#112233" },
              { color: undefined },
              { color: "#112233" },
              { color: "#445566" },
            ],
          },
        },
        catalog,
      ),
    ).toEqual(["#112233", "#445566", "#e6b800"]);
  });
});

describe("color conversions and contrast", () => {
  it("round-trips RGB, HSV, HSL, and HEX", () => {
    const rgb = { r: 37, g: 138, b: 136 };
    expect(rgbToHex(rgb)).toBe("#258a88");
    expect(hsvToRgb(rgbToHsv(rgb))).toEqual(rgb);
    const hsl = rgbToHsl(rgb);
    const back = hslToRgb(hsl);
    expect(Math.abs(back.r - rgb.r)).toBeLessThanOrEqual(2);
    expect(Math.abs(back.g - rgb.g)).toBeLessThanOrEqual(2);
    expect(Math.abs(back.b - rgb.b)).toBeLessThanOrEqual(2);
  });

  it("computes WCAG contrast against white paper", () => {
    expect(contrastAgainstWhite("#000000")).toBeCloseTo(21, 1);
    expect(contrastAgainstWhite("#ffffff")).toBeCloseTo(1, 1);
    expect(contrastAgainstWhite("#ffff99")).toBeLessThan(2);
    expect(contrastAgainstWhite("#258a88")).toBeGreaterThan(4);
  });
});

describe("color conversion", () => {
  it.each([
    ["#ff0000", [255, 0, 0], [0, 1, 1], [0, 100, 50]],
    ["yellow", [255, 255, 0], [60, 1, 1], [60, 100, 50]],
    ["green", [0, 255, 0], [120, 1, 1], [120, 100, 50]],
    ["cyan", [0, 255, 255], [180, 1, 1], [180, 100, 50]],
    ["blue", [0, 0, 255], [240, 1, 1], [240, 100, 50]],
    ["magenta", [255, 0, 255], [300, 1, 1], [300, 100, 50]],
    ["white", [255, 255, 255], [0, 0, 1], [0, 0, 100]],
    ["black", [0, 0, 0], [0, 0, 0], [0, 0, 0]],
    ["light red", [255, 153, 153], [0, 0.4, 1], [0, 100, 80]],
  ])("converts %s to HSV and HSL and back", (_, [r, g, b], [h, s, v], [hh, hs, hl]) => {
    const rgb = { r: r!, g: g!, b: b! };
    expect(rgbToHsv(rgb)).toEqual({ h, s, v });
    expect(rgbToHsl(rgb)).toEqual({ h: hh, s: hs, l: hl });
    expect(hsvToRgb({ h: h!, s: s!, v: v! })).toEqual(rgb);
    expect(hslToRgb({ h: hh!, s: hs!, l: hl! })).toEqual(rgb);
  });

  it("keeps grays without hue or saturation", () => {
    const gray = { r: 128, g: 128, b: 128 };
    expect(rgbToHsv(gray)).toEqual({ h: 0, s: 0, v: 128 / 255 });
    expect(rgbToHsl(gray)).toEqual({ h: 0, s: 0, l: 50 });
    expect(hsvToRgb({ h: 200, s: 0, v: 128 / 255 })).toEqual(gray);
  });

  it("wraps hues outside 0..360 and clamps the other channels", () => {
    const blue = { r: 0, g: 0, b: 255 };
    expect(hsvToRgb({ h: -120, s: 2, v: 9 })).toEqual(blue);
    expect(hslToRgb({ h: 600, s: 300, l: 50 })).toEqual(blue);
    expect(rgbToHex({ r: -20, g: 127.5, b: 999 })).toBe("#0080ff");
    expect(rgbToHsv({ r: -20, g: 0, b: 999 })).toEqual({ h: 240, s: 1, v: 1 });
  });

  it.each(["", "#", "#12", "#1234", "#1234567", "##fff", "#ggg", "rgb(0,0,0)"])(
    "rejects %j as a HEX color",
    (input) => {
      expect(normalizeHexColor(input)).toBeNull();
    },
  );
});
