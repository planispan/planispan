import type { AreaCutout, AreaMeasurementType, Point } from "../types/domain";
import {
  hasValidAreaCutouts,
  hasValidMeasurementPoints,
  isValidAreaCutout,
  polygonAreaPageUnitsSquared,
} from "./geometry";
import { ellipseParams } from "./quickShapesCore";

export interface SubtractedArea {
  type: AreaMeasurementType;
  points: Point[];
  cutouts?: AreaCutout[];
}

export type AreaSubtractionResult =
  /** Pieces are sorted by net area, largest first; the first one replaces the measurement. */
  | { status: "ok"; pieces: SubtractedArea[] }
  | { status: "outside" }
  | { status: "empty" }
  | { status: "invalid" };

export const SUBTRACTION_ELLIPSE_SEGMENTS = 72;

const VERTEX_TOLERANCE = 1e-6;
const PROBE_OFFSET = 1e-7;
const MIN_AREA = 1e-3;
/** Page points. What a hand-drawn cut leaves along an edge below this is not worth a measurement. */
const MIN_PIECE_THICKNESS = 1;

/** A ring of canonical vertex ids, remembering the shape it came from. */
interface InputRing {
  shape: AreaCutout;
  ids: number[];
}

interface Edge {
  from: number;
  to: number;
}

interface Segment {
  a: number;
  b: number;
  splits: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function shapeRing({ type, points }: AreaCutout): readonly Point[] {
  if (type !== "ellipse") return points;
  const { cx, cy, rx, ry } = ellipseParams(points);
  const step = (2 * Math.PI) / SUBTRACTION_ELLIPSE_SEGMENTS;
  // Enlarged so the polygon encloses the same area as the ellipse.
  const scale = Math.sqrt(step / Math.sin(step));
  return Array.from({ length: SUBTRACTION_ELLIPSE_SEGMENTS }, (_, index) => ({
    x: cx + rx * scale * Math.cos(index * step),
    y: cy + ry * scale * Math.sin(index * step),
  }));
}

function createVertexPool() {
  const vertices: Point[] = [];
  const cells = new Map<string, number[]>();
  const add = (point: Point): number => {
    const column = Math.floor(point.x / VERTEX_TOLERANCE);
    const row = Math.floor(point.y / VERTEX_TOLERANCE);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const id of cells.get(`${column + dx},${row + dy}`) ?? []) {
          const other = vertices[id]!;
          if (Math.hypot(other.x - point.x, other.y - point.y) <= VERTEX_TOLERANCE) return id;
        }
      }
    }
    const id = vertices.push({ x: point.x, y: point.y }) - 1;
    const key = `${column},${row}`;
    const cell = cells.get(key);
    if (cell) cell.push(id);
    else cells.set(key, [id]);
    return id;
  };
  return { vertices, add };
}

type VertexPool = ReturnType<typeof createVertexPool>;

/** Position of `p` along a→b when it touches the segment away from its ends, otherwise null. */
function parameterOnSegment(p: Point, a: Point, b: Point): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
  if (!(t > 0 && t < 1)) return null;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= VERTEX_TOLERANCE ? t : null;
}

function splitPair(first: Segment, second: Segment, pool: VertexPool): void {
  const { vertices } = pool;
  let touching = false;
  for (const [segment, other] of [
    [first, second],
    [second, first],
  ] as const) {
    for (const id of [other.a, other.b]) {
      if (id === segment.a || id === segment.b) {
        touching = true;
      } else if (
        parameterOnSegment(vertices[id]!, vertices[segment.a]!, vertices[segment.b]!) !== null
      ) {
        segment.splits.push(id);
        touching = true;
      }
    }
  }
  // Two segments that already meet at a vertex cannot also cross.
  if (touching) return;
  const a = vertices[first.a]!;
  const b = vertices[first.b]!;
  const c = vertices[second.a]!;
  const d = vertices[second.b]!;
  const denominator = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (denominator === 0) return;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / denominator;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / denominator;
  if (!(t > 0 && t < 1 && u > 0 && u < 1)) return;
  const id = pool.add({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
  first.splits.push(id);
  second.splits.push(id);
}

/** Splits every ring edge at all contacts and returns each resulting undirected edge once. */
function arrangeEdges(rings: readonly InputRing[], pool: VertexPool): Edge[] {
  const { vertices } = pool;
  const segments: Segment[] = [];
  for (const { ids } of rings) {
    ids.forEach((a, index) => {
      const b = ids[(index + 1) % ids.length]!;
      if (a === b) return;
      const p = vertices[a]!;
      const q = vertices[b]!;
      segments.push({
        a,
        b,
        splits: [],
        minX: Math.min(p.x, q.x) - VERTEX_TOLERANCE,
        minY: Math.min(p.y, q.y) - VERTEX_TOLERANCE,
        maxX: Math.max(p.x, q.x) + VERTEX_TOLERANCE,
        maxY: Math.max(p.y, q.y) + VERTEX_TOLERANCE,
      });
    });
  }
  segments.sort((left, right) => left.minX - right.minX);
  segments.forEach((segment, index) => {
    for (let next = index + 1; next < segments.length; next += 1) {
      const other = segments[next]!;
      if (other.minX > segment.maxX) break;
      if (other.minY <= segment.maxY && other.maxY >= segment.minY) {
        splitPair(segment, other, pool);
      }
    }
  });

  const edges = new Map<string, Edge>();
  for (const { a, b, splits } of segments) {
    const start = vertices[a]!;
    const end = vertices[b]!;
    const along = (id: number) =>
      (vertices[id]!.x - start.x) * (end.x - start.x) +
      (vertices[id]!.y - start.y) * (end.y - start.y);
    const chain = [a, ...splits.sort((left, right) => along(left) - along(right)), b];
    for (let index = 1; index < chain.length; index += 1) {
      const from = chain[index - 1]!;
      const to = chain[index]!;
      if (from !== to) edges.set(from < to ? `${from},${to}` : `${to},${from}`, { from, to });
    }
  }
  return [...edges.values()];
}

function isInsideRing(point: Point, ids: readonly number[], vertices: readonly Point[]): boolean {
  let inside = false;
  let previous = vertices[ids[ids.length - 1]!]!;
  for (const id of ids) {
    const current = vertices[id]!;
    if (
      current.y > point.y !== previous.y > point.y &&
      point.x <
        current.x + ((point.y - current.y) * (previous.x - current.x)) / (previous.y - current.y)
    ) {
      inside = !inside;
    }
    previous = current;
  }
  return inside;
}

function signedArea(ids: readonly number[], vertices: readonly Point[]): number {
  const origin = vertices[ids[0]!]!;
  let doubled = 0;
  for (let index = 1; index < ids.length - 1; index += 1) {
    const a = vertices[ids[index]!]!;
    const b = vertices[ids[index + 1]!]!;
    doubled += (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  }
  return doubled / 2;
}

/**
 * Keeps the edges that separate inside from outside, oriented with the interior on their left
 * (towards (-dy, dx), so outer rings have positive signed area and holes negative).
 * `before` and `after` are the net areas without and with the new cutout.
 */
function classifyEdges(
  edges: readonly Edge[],
  contour: InputRing,
  holes: readonly InputRing[],
  added: InputRing,
  vertices: readonly Point[],
): { boundary: Edge[]; before: number; after: number } {
  const origin = vertices[contour.ids[0]!]!;
  const boundary: Edge[] = [];
  let before = 0;
  let after = 0;
  for (const { from, to } of edges) {
    const a = vertices[from]!;
    const b = vertices[to]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const offset = Math.min(PROBE_OFFSET, length / 4) / length;
    const probe = (side: number) => {
      const point = {
        x: (a.x + b.x) / 2 - side * dy * offset,
        y: (a.y + b.y) / 2 + side * dx * offset,
      };
      const kept =
        isInsideRing(point, contour.ids, vertices) &&
        !holes.some((hole) => isInsideRing(point, hole.ids, vertices));
      return { kept, remains: kept && !isInsideRing(point, added.ids, vertices) };
    };
    const left = probe(1);
    const right = probe(-1);
    const cross = ((a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x)) / 2;
    if (left.kept !== right.kept) before += left.kept ? cross : -cross;
    if (left.remains !== right.remains) {
      after += left.remains ? cross : -cross;
      boundary.push(left.remains ? { from, to } : { from: to, to: from });
    }
  }
  return { boundary, before, after };
}

/** Splits a closed walk that revisits vertices into simple loops. */
function simpleLoops(walk: readonly number[]): number[][] {
  const loops: number[][] = [];
  const stack: number[] = [];
  const positions = new Map<number, number>();
  for (const id of walk) {
    const position = positions.get(id);
    if (position === undefined) {
      positions.set(id, stack.push(id) - 1);
      continue;
    }
    const loop = stack.splice(position + 1);
    for (const removed of loop) positions.delete(removed);
    loops.push([id, ...loop]);
  }
  loops.push(stack);
  return loops;
}

function chainRings(boundary: readonly Edge[], vertices: readonly Point[]): number[][] | null {
  const outgoing = new Map<number, Edge[]>();
  for (const edge of boundary) {
    const list = outgoing.get(edge.from);
    if (list) list.push(edge);
    else outgoing.set(edge.from, [edge]);
  }
  const angle = (from: number, to: number) =>
    Math.atan2(vertices[to]!.y - vertices[from]!.y, vertices[to]!.x - vertices[from]!.x);

  const used = new Set<Edge>();
  const rings: number[][] = [];
  for (const start of boundary) {
    if (used.has(start)) continue;
    const walk: number[] = [];
    let edge = start;
    do {
      used.add(edge);
      walk.push(edge.from);
      const back = angle(edge.to, edge.from);
      let next: Edge | undefined;
      let smallestTurn = Infinity;
      // The first edge clockwise from the way back bounds the same wedge of interior.
      for (const candidate of outgoing.get(edge.to) ?? []) {
        let turn = back - angle(candidate.from, candidate.to);
        while (turn <= 0) turn += 2 * Math.PI;
        if (turn < smallestTurn) {
          smallestTurn = turn;
          next = candidate;
        }
      }
      if (!next || (next !== start && used.has(next))) return null;
      edge = next;
    } while (edge !== start);
    rings.push(...simpleLoops(walk));
  }
  return rings;
}

/** Drops the straight-through vertices that splitting introduced; authored ones stay. */
function removeSplitVertices(
  ids: readonly number[],
  original: ReadonlySet<number>,
  vertices: readonly Point[],
): number[] {
  const result = [...ids];
  for (let index = result.length - 1; index >= 0 && result.length > 3; index -= 1) {
    const id = result[index]!;
    if (original.has(id)) continue;
    const previous = vertices[result[(index + result.length - 1) % result.length]!]!;
    const next = vertices[result[(index + 1) % result.length]!]!;
    if (parameterOnSegment(vertices[id]!, previous, next) !== null) result.splice(index, 1);
  }
  return result;
}

function isSameCycle(a: readonly number[], b: readonly number[]): boolean {
  const start = b.indexOf(a[0]!);
  if (a.length !== b.length || start < 0) return false;
  return [1, -1].some((direction) =>
    a.every((id, index) => id === b[(start + direction * index + b.length) % b.length]),
  );
}

function netArea(piece: SubtractedArea): number {
  const area = (shape: AreaCutout) => {
    if (shape.type !== "ellipse") return polygonAreaPageUnitsSquared(shape.points);
    const { rx, ry } = ellipseParams(shape.points);
    return Math.PI * rx * ry;
  };
  return (piece.cutouts ?? []).reduce((total, cutout) => total - area(cutout), area(piece));
}

/** Mean width of a long piece: a strip of area A and outline P is about 2A / P wide. */
function thickness(piece: SubtractedArea): number {
  const outline = shapeRing(piece);
  const perimeter = outline.reduce((total, point, index) => {
    const next = outline[(index + 1) % outline.length]!;
    return total + Math.hypot(next.x - point.x, next.y - point.y);
  }, 0);
  return (2 * netArea(piece)) / perimeter;
}

/** The pieces worth a measurement of their own: the largest, and any wide enough to be seen. */
export function withoutSlivers(pieces: readonly SubtractedArea[]): SubtractedArea[] {
  return pieces.filter((piece, index) => index === 0 || thickness(piece) >= MIN_PIECE_THICKNESS);
}

/** Boolean subtraction of the participating shapes, as pieces with their own holes. */
function subtractShapes(
  contourShape: AreaCutout,
  holeShapes: readonly AreaCutout[],
  addedShape: AreaCutout,
): AreaSubtractionResult {
  const pool = createVertexPool();
  const { vertices } = pool;
  const toRing = (shape: AreaCutout): InputRing => ({
    shape,
    ids: shapeRing(shape).map(pool.add),
  });
  const contour = toRing(contourShape);
  const holes = holeShapes.map(toRing);
  const added = toRing(addedShape);
  const inputs = [contour, ...holes, added];
  const original = new Set(inputs.flatMap((ring) => ring.ids));

  const edges = arrangeEdges(inputs, pool);
  const { boundary, before, after } = classifyEdges(edges, contour, holes, added, vertices);
  if (before - after < MIN_AREA) return { status: "outside" };
  if (after < MIN_AREA) return { status: "empty" };
  const rings = chainRings(boundary, vertices);
  if (!rings) return { status: "invalid" };

  // A ring that came through untouched keeps the exact shape it was authored as.
  const toShape = (ids: readonly number[]): AreaCutout => {
    const source = inputs.find((ring) => isSameCycle(ids, ring.ids));
    return source
      ? source.shape
      : { type: "polygon", points: ids.map((id) => ({ ...vertices[id]! })) };
  };
  const outers: { ids: number[]; area: number; holes: AreaCutout[] }[] = [];
  const inners: number[][] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const ids = removeSplitVertices(ring, original, vertices);
    const area = signedArea(ids, vertices);
    if (Math.abs(area) < MIN_AREA) continue;
    if (area > 0) outers.push({ ids, area, holes: [] });
    else inners.push(ids);
  }
  outers.sort((left, right) => left.area - right.area);
  for (const ids of inners) {
    const a = vertices[ids[0]!]!;
    const b = vertices[ids[1]!]!;
    const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const outer = outers.find((candidate) => isInsideRing(midpoint, candidate.ids, vertices));
    if (!outer) return { status: "invalid" };
    outer.holes.push(toShape(ids));
  }
  return {
    status: "ok",
    pieces: outers.map(({ ids, holes: cutouts }) => {
      const { type, points } = toShape(ids);
      return cutouts.length > 0 ? { type, points, cutouts } : { type, points };
    }),
  };
}

export function subtractFromArea(area: SubtractedArea, cutout: AreaCutout): AreaSubtractionResult {
  const existing = area.cutouts ?? [];
  if (
    !hasValidMeasurementPoints(area.type, area.points) ||
    !hasValidMeasurementPoints(cutout.type, cutout.points)
  ) {
    return { status: "invalid" };
  }
  if (isValidAreaCutout(area.type, area.points, cutout, existing)) {
    return {
      status: "ok",
      pieces: [{ type: area.type, points: area.points, cutouts: [...existing, cutout] }],
    };
  }
  if (existing.some((other) => isValidAreaCutout(other.type, other.points, cutout))) {
    return { status: "outside" };
  }

  // A box far larger than both shapes turns the validator into an exact disjointness test.
  const isApart = (other: AreaCutout) => {
    const points = [...cutout.points, ...other.points];
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const margin = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const left = Math.min(...xs) - margin;
    const right = Math.max(...xs) + margin;
    const top = Math.min(...ys) - margin;
    const bottom = Math.max(...ys) + margin;
    const box = [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];
    return isValidAreaCutout("rectangle", box, cutout, [other]);
  };

  const held = new Set(existing.filter(isApart));
  for (;;) {
    const result = subtractShapes(
      { type: area.type, points: area.points },
      existing.filter((other) => !held.has(other)),
      cutout,
    );
    if (result.status !== "ok") return result;

    const { pieces } = result;
    const unplaced = [...held].filter((other) => {
      const piece = pieces.find((candidate) =>
        isValidAreaCutout(candidate.type, candidate.points, other, candidate.cutouts),
      );
      if (piece) piece.cutouts = [...(piece.cutouts ?? []), other];
      return !piece;
    });
    // The ellipse approximation can reach a neighbour the exact shape misses: merge it in.
    if (unplaced.length > 0) {
      for (const other of unplaced) held.delete(other);
      continue;
    }

    const kept = pieces.filter((piece) => netArea(piece) >= MIN_AREA);
    if (kept.length === 0) return { status: "empty" };
    const valid = kept.every(
      (piece) =>
        hasValidMeasurementPoints(piece.type, piece.points) &&
        hasValidAreaCutouts(piece.type, piece.points, piece.cutouts),
    );
    if (!valid) return { status: "invalid" };
    return { status: "ok", pieces: kept.sort((left, right) => netArea(right) - netArea(left)) };
  }
}
