import { describe, expect, it } from "vitest";
import type { AreaCutout, Point } from "../types/domain";
import {
  subtractFromArea,
  SUBTRACTION_ELLIPSE_SEGMENTS,
  withoutSlivers,
  type SubtractedArea,
} from "./areaSubtraction";
import {
  hasValidAreaCutouts,
  hasValidMeasurementPoints,
  polygonAreaPageUnitsSquared,
} from "./geometry";

const ring = (...coordinates: [number, number][]): Point[] =>
  coordinates.map(([x, y]) => ({ x, y }));
const box = (x0: number, y0: number, x1: number, y1: number): Point[] =>
  ring([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
const rect = (x0: number, y0: number, x1: number, y1: number): AreaCutout => ({
  type: "rectangle",
  points: box(x0, y0, x1, y1),
});
const ellipse = (x0: number, y0: number, x1: number, y1: number): AreaCutout => ({
  type: "ellipse",
  points: box(x0, y0, x1, y1),
});
const polygon = (...coordinates: [number, number][]): AreaCutout => ({
  type: "polygon",
  points: ring(...coordinates),
});

const square: SubtractedArea = { type: "polygon", points: box(0, 0, 100, 100) };

function shapeArea(shape: AreaCutout): number {
  if (shape.type !== "ellipse") return polygonAreaPageUnitsSquared(shape.points);
  const [a, , c] = shape.points;
  return (Math.PI * Math.abs(c!.x - a!.x) * Math.abs(c!.y - a!.y)) / 4;
}

function netArea(piece: SubtractedArea): number {
  return (piece.cutouts ?? []).reduce((total, hole) => total - shapeArea(hole), shapeArea(piece));
}

function pieces(area: SubtractedArea, cutout: AreaCutout): SubtractedArea[] {
  const result = subtractFromArea(area, cutout);
  if (result.status !== "ok") throw new Error(`Expected pieces, got ${result.status}`);
  for (const piece of result.pieces) {
    expect(hasValidMeasurementPoints(piece.type, piece.points)).toBe(true);
    expect(hasValidAreaCutouts(piece.type, piece.points, piece.cutouts)).toBe(true);
  }
  return result.pieces;
}

const areas = (result: SubtractedArea[]) => result.map((piece) => Math.round(netArea(piece)));

describe("withoutSlivers", () => {
  it("drops the strip a hand-drawn cut leaves along an edge, but not a narrow piece", () => {
    const strip = pieces(square, rect(80, -5, 99.8, 105));
    expect(areas(strip)).toEqual([8000, 20]);
    expect(areas(withoutSlivers(strip))).toEqual([8000]);
    expect(withoutSlivers(pieces(square, rect(80, -5, 97, 105)))).toHaveLength(2);
  });

  it("keeps the largest piece however thin it is", () => {
    const thin = pieces(square, rect(0.4, -5, 105, 105));
    expect(withoutSlivers(thin)).toEqual(thin);
  });
});

describe("subtractFromArea", () => {
  it("adds an interior cutout without touching the shapes", () => {
    const outer: SubtractedArea = { type: "ellipse", points: box(0, 0, 100, 100) };
    const cutout = ellipse(40, 40, 60, 60);
    const [piece] = pieces(outer, cutout);
    expect(piece).toEqual({ type: "ellipse", points: outer.points, cutouts: [cutout] });
  });

  it.each([
    ["a corner", rect(80, 80, 120, 120), 9600, 6],
    ["a whole side", rect(80, -10, 120, 110), 8000, 4],
    ["a side bite", rect(80, 40, 120, 60), 9600, 8],
    ["collinear edges", rect(20, 0, 60, 20), 9200, 8],
    ["a vertex on an edge", polygon([60, 40], [100, 40], [120, 60], [60, 60]), 9200, 8],
  ])("cuts %s out of the contour", (_name, cutout, expected, vertexCount) => {
    const [piece, ...rest] = pieces(square, cutout);
    expect(rest).toHaveLength(0);
    expect(piece!.cutouts).toBeUndefined();
    expect(piece!.points.length).toBeLessThanOrEqual(vertexCount);
    expect(netArea(piece!)).toBeCloseTo(expected, 6);
  });

  it("splits into two or three pieces, largest first", () => {
    expect(areas(pieces(square, rect(30, -10, 40, 110)))).toEqual([6000, 3000]);
    const comb = polygon(
      [20, -10],
      [30, -10],
      [30, 105],
      [60, 105],
      [60, -10],
      [80, -10],
      [80, 120],
      [20, 120],
    );
    expect(areas(pieces(square, comb))).toEqual([3000, 2000, 2000]);
  });

  it("handles a concave contour", () => {
    const u: SubtractedArea = {
      type: "polygon",
      points: ring([0, 0], [30, 0], [30, 70], [70, 70], [70, 0], [100, 0], [100, 100], [0, 100]),
    };
    expect(areas(pieces(u, rect(-10, 40, 110, 50)))).toEqual([4200, 1200, 1200]);
  });

  it("accepts both windings", () => {
    const reversed: SubtractedArea = { type: "polygon", points: [...square.points].reverse() };
    const cutout = polygon([80, 120], [120, 120], [120, 80], [80, 80]);
    for (const outer of [square, reversed]) {
      expect(areas(pieces(outer, cutout))).toEqual([9600]);
      expect(areas(pieces(outer, polygon(...[...cutout.points].reverse().map(xy))))).toEqual([
        9600,
      ]);
    }
  });

  it("keeps precision with large decimal coordinates", () => {
    const offset = 1_234_567.891;
    const outer: SubtractedArea = {
      type: "polygon",
      points: box(offset, offset, offset + 100.3, offset + 100.7),
    };
    const [piece] = pieces(outer, rect(offset + 50.1, offset - 5, offset + 200, offset + 20.2));
    expect(netArea(piece!)).toBeCloseTo(100.3 * 100.7 - 50.2 * 20.2, 4);
  });

  it("merges overlapping cutouts and keeps the contour exact", () => {
    const outer: SubtractedArea = {
      type: "rectangle",
      points: box(0, 0, 100, 100),
      cutouts: [rect(20, 20, 40, 40)],
    };
    const [piece] = pieces(outer, rect(30, 30, 60, 60));
    expect(piece!.type).toBe("rectangle");
    expect(piece!.points).toBe(outer.points);
    expect(piece!.cutouts).toHaveLength(1);
    expect(netArea(piece!)).toBeCloseTo(10000 - 400 - 900 + 100, 6);
  });

  it("opens an existing cutout to the outside", () => {
    const [piece] = pieces({ ...square, cutouts: [rect(70, 40, 90, 60)] }, rect(80, 45, 120, 55));
    expect(piece!.cutouts).toBeUndefined();
    expect(netArea(piece!)).toBeCloseTo(10000 - 400 - 200 + 100, 6);
  });

  it("leaves an island inside a ring of cutouts", () => {
    const outer = {
      ...square,
      cutouts: [polygon([20, 20], [80, 20], [80, 30], [30, 30], [30, 80], [20, 80])],
    };
    const cutout = polygon([70, 25], [80, 25], [80, 80], [25, 80], [25, 70], [70, 70]);
    const result = pieces(outer, cutout);
    expect(areas(result)).toEqual([10000 - 3600, 1600]);
    expect(result[0]!.cutouts).toHaveLength(1);
  });

  it("preserves untouched cutouts and drops swallowed ones", () => {
    const untouched = ellipse(10, 10, 30, 30);
    const swallowed = rect(70, 70, 80, 80);
    const [piece] = pieces({ ...square, cutouts: [untouched, swallowed] }, rect(60, 60, 110, 110));
    expect(piece!.cutouts).toEqual([untouched]);
    expect(piece!.cutouts![0]).toBe(untouched);
    expect(netArea(piece!)).toBeCloseTo(10000 - 1600 - Math.PI * 100, 4);
  });

  it("keeps the authored shape of a cutout that swallows another", () => {
    const cutout = ellipse(20, 20, 80, 80);
    const [piece] = pieces({ ...square, cutouts: [rect(45, 45, 55, 55)] }, cutout);
    expect(piece!.cutouts).toEqual([cutout]);
  });

  it("assigns preserved cutouts to the piece that contains them", () => {
    const left = rect(10, 10, 20, 20);
    const right = ellipse(70, 70, 90, 90);
    const result = pieces({ ...square, cutouts: [left, right] }, rect(40, -10, 50, 110));
    expect(result.map((piece) => piece.cutouts)).toEqual([[right], [left]]);
  });

  it("approximates ellipses without changing their area", () => {
    const circle: SubtractedArea = { type: "ellipse", points: box(0, 0, 100, 100) };
    const [half] = pieces(circle, rect(50, -10, 120, 110));
    expect(half!.type).toBe("polygon");
    expect(half!.points.length).toBeGreaterThan(SUBTRACTION_ELLIPSE_SEGMENTS / 2);
    expect(Math.abs(netArea(half!) / (Math.PI * 1250) - 1)).toBeLessThan(0.001);

    const [bitten] = pieces(square, ellipse(70, 30, 130, 70));
    expect(Math.abs((10000 - netArea(bitten!)) / (Math.PI * 300) - 1)).toBeLessThan(0.001);
  });

  it("reports cutouts that remove nothing", () => {
    const status = (area: SubtractedArea, cutout: AreaCutout) =>
      subtractFromArea(area, cutout).status;
    expect(status(square, rect(200, 200, 300, 300))).toBe("outside");
    expect(status(square, rect(100, 0, 150, 100))).toBe("outside");
    expect(status({ ...square, cutouts: [rect(20, 20, 60, 60)] }, rect(30, 30, 40, 40))).toBe(
      "outside",
    );
    expect(status({ ...square, cutouts: [rect(20, 20, 60, 60)] }, rect(20, 30, 40, 40))).toBe(
      "outside",
    );
  });

  it("reports cutouts that remove everything", () => {
    expect(subtractFromArea(square, rect(-10, -10, 110, 110)).status).toBe("empty");
    expect(subtractFromArea(square, rect(0, 0, 100, 100)).status).toBe("empty");
    const circle: SubtractedArea = { type: "ellipse", points: box(0, 0, 100, 100) };
    expect(subtractFromArea(circle, ellipse(0, 0, 100, 100)).status).toBe("empty");
  });

  it("rejects degenerate and unrepresentable geometry", () => {
    expect(subtractFromArea(square, polygon([0, 0], [10, 10], [20, 20])).status).toBe("invalid");
    // The remaining hole would touch the contour at a single point.
    expect(subtractFromArea(square, polygon([100, 50], [60, 70], [60, 30])).status).toBe("invalid");
    const pinched = polygon([100, 50], [110, 40], [110, 60]);
    expect(subtractFromArea(square, pinched).status).toBe("outside");
    expect(
      subtractFromArea(
        { ...square, cutouts: [polygon([100 - 40, 30], [99, 50], [60, 70])] },
        polygon([99, 50], [100, 50], [70, 80], [60, 70]),
      ).status,
    ).toBe("invalid");
  });

  it("conserves area for random star polygons and convex cutouts", () => {
    let seed = 0x2f6e2b1;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const star = (cx: number, cy: number, count: number, min: number, max: number): Point[] =>
      Array.from({ length: count }, (_, index) => {
        const angle = ((index + random() * 0.8) / count) * 2 * Math.PI;
        const radius = min + random() * (max - min);
        return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
      });
    const convex = (): Point[] => {
      const cx = random() * 200 - 50;
      const cy = random() * 200 - 50;
      if (random() < 0.5) {
        // Integer boxes provoke shared and collinear edges between successive cuts.
        const x = Math.round(cx / 10) * 10;
        const y = Math.round(cy / 10) * 10;
        return box(x, y, x + 10 + Math.floor(random() * 8) * 10, y + 20);
      }
      const count = 3 + Math.floor(random() * 6);
      const radius = 10 + random() * 60;
      return Array.from({ length: count }, (_, index) => {
        const angle = ((index + random() * 0.6) / count) * 2 * Math.PI;
        return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
      });
    };

    let checked = 0;
    for (let trial = 0; trial < 400; trial += 1) {
      const outer: SubtractedArea = {
        type: "polygon",
        points: random() < 0.3 ? box(0, 0, 100, 100) : star(50, 50, 5 + (trial % 20), 20, 70),
      };
      const cutout: AreaCutout = { type: "polygon", points: convex() };
      if (!hasValidMeasurementPoints("polygon", outer.points)) continue;
      if (!hasValidMeasurementPoints("polygon", cutout.points)) continue;

      const result = subtractFromArea(outer, cutout);
      const total = polygonAreaPageUnitsSquared(outer.points);
      const shared = clipArea(outer.points, cutout.points);
      expect(result.status, `trial ${trial}`).not.toBe("invalid");
      checked += 1;
      if (result.status === "outside") expect(shared).toBeLessThan(0.01);
      if (result.status === "empty") expect(total - shared).toBeLessThan(0.01);
      if (result.status !== "ok") continue;
      const remaining = pieces(outer, cutout).reduce((sum, piece) => sum + netArea(piece), 0);
      expect(remaining, `trial ${trial}`).toBeCloseTo(total - shared, 2);

      // A second cut exercises existing cutouts; B∩(A−previous) is measured piece by piece.
      const next: AreaCutout = { type: "polygon", points: convex() };
      const first = result.pieces[0]!;
      const second = subtractFromArea(first, next);
      if (second.status !== "ok") continue;
      const overlap = (first.cutouts ?? []).reduce(
        (sum, hole) => sum - clipArea(hole.points, next.points),
        clipArea(first.points, next.points),
      );
      const left = pieces(first, next).reduce((sum, piece) => sum + netArea(piece), 0);
      expect(left, `second cut of trial ${trial}`).toBeCloseTo(netArea(first) - overlap, 2);
    }
    expect(checked).toBeGreaterThanOrEqual(300);
  });
});

function xy(point: Point): [number, number] {
  return [point.x, point.y];
}

/** Sutherland–Hodgman area of the intersection with a convex clip ring of positive winding. */
function clipArea(subject: readonly Point[], clip: readonly Point[]): number {
  let output = [...subject];
  clip.forEach((a, index) => {
    const b = clip[(index + 1) % clip.length]!;
    const side = (p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const input = output;
    output = [];
    input.forEach((current, position) => {
      const previous = input[(position + input.length - 1) % input.length]!;
      const from = side(previous);
      const to = side(current);
      if (from >= 0 !== to >= 0) {
        const t = from / (from - to);
        output.push({
          x: previous.x + t * (current.x - previous.x),
          y: previous.y + t * (current.y - previous.y),
        });
      }
      if (to >= 0) output.push(current);
    });
  });
  const doubled = output.reduce((sum, point, index) => {
    const next = output[(index + 1) % output.length]!;
    return sum + point.x * next.y - next.x * point.y;
  }, 0);
  return Math.abs(doubled) / 2;
}
