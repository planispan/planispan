import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { LogicalPageBounds, Point } from "../../types/domain";
import { clipSegmentToPage, type SnapTarget } from "./snapping";

// PDF.js operator numbers (stable PDF.js OPS / DrawOPS encodings).
const OP_SAVE = 10;
const OP_RESTORE = 11;
const OP_TRANSFORM = 12;
const OP_MOVE_TO = 13;
const OP_LINE_TO = 14;
const OP_CLOSE_PATH = 18;
const OP_RECTANGLE = 19;
const OP_END_PATH = 28;
const OP_PAINT_FORM_XOBJECT_BEGIN = 74;
const OP_PAINT_FORM_XOBJECT_END = 75;
const OP_BEGIN_ANNOTATION = 80;
const OP_END_ANNOTATION = 81;
const OP_CONSTRUCT_PATH = 91;

const DRAW_MOVE_TO = 0;
const DRAW_LINE_TO = 1;
const DRAW_CURVE_TO = 2;
const DRAW_QUADRATIC_CURVE_TO = 3;
const DRAW_CLOSE_PATH = 4;

export const MAX_PDF_SEGMENTS = 30_000;
export const MAX_PDF_VERTICES = 60_000;
export const MAX_PDF_INTERSECTIONS = 10_000;
/** Memory ceiling for segments collected before the longest ones are selected. */
const MAX_COLLECTED_SEGMENTS = 300_000;
const MIN_SEGMENT_LENGTH = 0.5;
const MIN_MIDPOINT_SEGMENT_LENGTH = 8;
const VERTEX_QUANTIZE = 10; // 0.1 page-unit grid for deduplicating shared corners.
const INTERSECTION_GRID_CELL = 40;
const MAX_INTERSECTION_CELL_SEGMENTS = 48;
/** Time and memory ceiling for the cells visited while filling the intersection grid. */
const MAX_INTERSECTION_CELL_VISITS = 500_000;
/** Widens the grid walk so that a crossing on a cell border is not lost to rounding. */
const INTERSECTION_CELL_MARGIN = 1e-3;
const PDF_SNAP_MEASUREMENT_ID = "__pdf__";
const PDF_SNAP_MEASUREMENT_INDEX = 1_000_000;
const MAX_CACHED_PAGE_TARGETS = 3;

type Matrix6 = [number, number, number, number, number, number];

export interface VectorSnapData {
  /** Flat [x0, y0, x1, y1, ...] vertex coordinates (endpoints, midpoints, intersections). */
  vertices: Float32Array;
  /** Flat [x0, y0, x1, y1, ...] segment coordinates in logical page units. */
  segments: Float32Array;
}

function multiplyMatrix(a: Matrix6, b: Matrix6): Matrix6 {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/** Applies an operator matrix argument; PDF.js passes plain or typed arrays, or null. */
function concatMatrix(ctm: Matrix6, matrix: unknown): Matrix6 {
  if (!matrix) return ctm;
  const [a, b, c, d, e, f] = Array.from(matrix as ArrayLike<number>) as Matrix6;
  return multiplyMatrix(ctm, [a, b, c, d, e, f]);
}

function applyMatrix(m: Matrix6, x: number, y: number): Point {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function segmentIntersection(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): Point | null {
  const abx = bx - ax;
  const aby = by - ay;
  const cdx = dx - cx;
  const cdy = dy - cy;
  const denom = abx * cdy - aby * cdx;
  if (Math.abs(denom) < 1e-6) return null;
  const acx = cx - ax;
  const acy = cy - ay;
  const t = (acx * cdy - acy * cdx) / denom;
  const u = (acx * aby - acy * abx) / denom;
  // Exclude endpoints (already captured as vertices); keep interior crossings only.
  if (t <= 1e-4 || t >= 1 - 1e-4 || u <= 1e-4 || u >= 1 - 1e-4) return null;
  const x = ax + t * abx;
  const y = ay + t * aby;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** Segment indices from longest to shortest; equal lengths keep drawing order. */
function rankByLength(coords: readonly number[]): Uint32Array {
  const lengths = new Float64Array(coords.length / 4);
  const order = new Uint32Array(lengths.length);
  for (let i = 0; i < lengths.length; i += 1) {
    const base = i * 4;
    lengths[i] = Math.hypot(
      coords[base + 2]! - coords[base]!,
      coords[base + 3]! - coords[base + 1]!,
    );
    order[i] = i;
  }
  return order.sort((a, b) => lengths[b]! - lengths[a]! || a - b);
}

/** Keeps the longest segments, still in drawing order. */
function keepLongestSegments(coords: number[], limit: number): number[] {
  if (coords.length / 4 <= limit) return coords;
  const selected = rankByLength(coords).subarray(0, limit).sort();
  const kept: number[] = [];
  for (const s of selected) {
    const base = s * 4;
    kept.push(coords[base]!, coords[base + 1]!, coords[base + 2]!, coords[base + 3]!);
  }
  return kept;
}

/** Visits every grid cell that an on-page segment passes through or touches. */
function forEachCrossedCell(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  visit: (cx: number, cy: number) => void,
): void {
  const cellOf = (value: number) => Math.max(0, Math.floor(value / INTERSECTION_GRID_CELL));
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const lastCx = cellOf(maxX + INTERSECTION_CELL_MARGIN);
  for (let cx = cellOf(minX - INTERSECTION_CELL_MARGIN); cx <= lastCx; cx += 1) {
    let fromY = y0;
    let toY = y1;
    if (x0 !== x1) {
      // The part of the segment inside this column.
      const left = cx * INTERSECTION_GRID_CELL - INTERSECTION_CELL_MARGIN;
      const right = (cx + 1) * INTERSECTION_GRID_CELL + INTERSECTION_CELL_MARGIN;
      const slope = (y1 - y0) / (x1 - x0);
      fromY = y0 + (Math.max(minX, left) - x0) * slope;
      toY = y0 + (Math.min(maxX, right) - x0) * slope;
    }
    const lastCy = cellOf(Math.max(fromY, toY) + INTERSECTION_CELL_MARGIN);
    for (let cy = cellOf(Math.min(fromY, toY) - INTERSECTION_CELL_MARGIN); cy <= lastCy; cy += 1) {
      visit(cx, cy);
    }
  }
}

function quantizedKey(x: number, y: number): string {
  return `${Math.round(x * VERTEX_QUANTIZE)},${Math.round(y * VERTEX_QUANTIZE)}`;
}

/**
 * Extracts vector line segments, endpoints, midpoints, and interior crossings from a PDF page's
 * operator list in logical page coordinates, bounded for dense CAD drawings: exact duplicate
 * segments are dropped and, beyond the limit, the longest ones are kept.
 */
export function extractVectorSnapGeometry(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  viewportTransform: readonly number[],
  bounds: LogicalPageBounds,
): VectorSnapData {
  const baseMatrix: Matrix6 = [
    viewportTransform[0] ?? 1,
    viewportTransform[1] ?? 0,
    viewportTransform[2] ?? 0,
    viewportTransform[3] ?? 1,
    viewportTransform[4] ?? 0,
    viewportTransform[5] ?? 0,
  ];
  let ctm: Matrix6 = [...baseMatrix];
  let stack: Matrix6[] = [];
  // Graphics state outside each open form XObject; inner save/restore cannot reach it.
  const formStates: { ctm: Matrix6; stack: Matrix6[] }[] = [];

  const collectedCoords: number[] = [];
  const seenSegments = new Set<string>();
  const curveCoords: number[] = [];
  const vertexCoords: number[] = [];
  const seenVertices = new Set<string>();

  function collectionFull(): boolean {
    return collectedCoords.length / 4 >= MAX_COLLECTED_SEGMENTS;
  }

  function addCurveEnd(point: Point): void {
    if (curveCoords.length / 2 < MAX_PDF_VERTICES) curveCoords.push(point.x, point.y);
  }

  function addVertex(x: number, y: number, limit: number): void {
    if (vertexCoords.length / 2 >= limit) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) return;
    const key = quantizedKey(x, y);
    if (seenVertices.has(key)) return;
    seenVertices.add(key);
    vertexCoords.push(x, y);
  }

  function addSegment(p0: Point, p1: Point): void {
    if (collectionFull()) return;
    const clipped = clipSegmentToPage(p0, p1, bounds);
    if (!clipped) return;
    const { start, end } = clipped;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (!(length >= MIN_SEGMENT_LENGTH)) return;
    const startKey = quantizedKey(start.x, start.y);
    const endKey = quantizedKey(end.x, end.y);
    const key = startKey < endKey ? `${startKey};${endKey}` : `${endKey};${startKey}`;
    if (seenSegments.has(key)) return;
    seenSegments.add(key);
    collectedCoords.push(start.x, start.y, end.x, end.y);
  }

  function consumeDrawOps(data: ArrayLike<number>): void {
    let start: Point | null = null;
    let current: Point | null = null;
    let index = 0;
    while (index < data.length && !collectionFull()) {
      const cmd = data[index++]!;
      if (cmd === DRAW_MOVE_TO) {
        const pt = applyMatrix(ctm, data[index++] ?? 0, data[index++] ?? 0);
        start = pt;
        current = pt;
      } else if (cmd === DRAW_LINE_TO) {
        const pt = applyMatrix(ctm, data[index++] ?? 0, data[index++] ?? 0);
        if (current) addSegment(current, pt);
        current = pt;
      } else if (cmd === DRAW_CURVE_TO) {
        const end = applyMatrix(ctm, data[index + 4] ?? 0, data[index + 5] ?? 0);
        index += 6;
        if (current) addCurveEnd(current);
        addCurveEnd(end);
        current = end;
      } else if (cmd === DRAW_QUADRATIC_CURVE_TO) {
        const end = applyMatrix(ctm, data[index + 2] ?? 0, data[index + 3] ?? 0);
        index += 4;
        if (current) addCurveEnd(current);
        addCurveEnd(end);
        current = end;
      } else if (cmd === DRAW_CLOSE_PATH) {
        if (current && start) addSegment(current, start);
        current = start;
      } else {
        break;
      }
    }
  }

  function consumeLegacyOps(ops: readonly number[], coords: readonly number[]): void {
    let start: Point | null = null;
    let current: Point | null = null;
    let ci = 0;
    for (let i = 0; i < ops.length && !collectionFull(); i += 1) {
      const op = ops[i];
      if (op === OP_MOVE_TO) {
        const pt = applyMatrix(ctm, coords[ci++] ?? 0, coords[ci++] ?? 0);
        start = pt;
        current = pt;
      } else if (op === OP_LINE_TO) {
        const pt = applyMatrix(ctm, coords[ci++] ?? 0, coords[ci++] ?? 0);
        if (current) addSegment(current, pt);
        current = pt;
      } else if (op === OP_RECTANGLE) {
        const x = coords[ci++] ?? 0;
        const y = coords[ci++] ?? 0;
        const w = coords[ci++] ?? 0;
        const h = coords[ci++] ?? 0;
        const p0 = applyMatrix(ctm, x, y);
        const p1 = applyMatrix(ctm, x + w, y);
        const p2 = applyMatrix(ctm, x + w, y + h);
        const p3 = applyMatrix(ctm, x, y + h);
        addSegment(p0, p1);
        addSegment(p1, p2);
        addSegment(p2, p3);
        addSegment(p3, p0);
        start = p0;
        current = p0;
      } else if (op === OP_CLOSE_PATH) {
        if (current && start) addSegment(current, start);
        current = start;
      } else if (op === 15) {
        // curveTo: 6 coords
        const end = applyMatrix(ctm, coords[ci + 4] ?? 0, coords[ci + 5] ?? 0);
        ci += 6;
        current = end;
      } else if (op === 16 || op === 17) {
        // curveTo2 / curveTo3: 4 coords
        const end = applyMatrix(ctm, coords[ci + 2] ?? 0, coords[ci + 3] ?? 0);
        ci += 4;
        current = end;
      }
    }
  }

  let standaloneStart: Point | null = null;
  let standaloneCurrent: Point | null = null;
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | undefined;
    if (fn === OP_SAVE) {
      stack.push([...ctm]);
    } else if (fn === OP_RESTORE) {
      const prev = stack.pop();
      if (prev) ctm = prev;
    } else if (fn === OP_PAINT_FORM_XOBJECT_BEGIN) {
      formStates.push({ ctm, stack });
      stack = [];
      ctm = concatMatrix(ctm, args?.[0]);
    } else if (fn === OP_PAINT_FORM_XOBJECT_END) {
      const outer = formStates.pop();
      if (outer) ({ ctm, stack } = outer);
    } else if (fn === OP_BEGIN_ANNOTATION) {
      // Like the PDF.js canvas: annotations start from the viewport, not the page's final state.
      stack = [];
      // args: [id, rect, transform, matrix, hasOwnCanvas]
      ctm = concatMatrix(concatMatrix(baseMatrix, args?.[2]), args?.[3]);
    } else if (fn === OP_END_ANNOTATION) {
      stack = [];
      ctm = baseMatrix;
    } else if (fn === OP_TRANSFORM && Array.isArray(args) && args.length >= 6) {
      ctm = multiplyMatrix(ctm, [
        Number(args[0]),
        Number(args[1]),
        Number(args[2]),
        Number(args[3]),
        Number(args[4]),
        Number(args[5]),
      ]);
    } else if (fn === OP_CONSTRUCT_PATH && Array.isArray(args)) {
      if (typeof args[0] === "number") {
        // PDF.js v5 format: [paintOp, [Float32Array], minMax]. Skip clip-only/endPath.
        if (args[0] === OP_END_PATH) continue;
        const pathData = Array.isArray(args[1]) ? args[1][0] : args[1];
        if (pathData && typeof (pathData as ArrayLike<number>).length === "number") {
          consumeDrawOps(pathData as ArrayLike<number>);
        }
      } else if (Array.isArray(args[0]) && Array.isArray(args[1])) {
        consumeLegacyOps(args[0] as number[], args[1] as number[]);
      }
    } else if (fn === OP_MOVE_TO && Array.isArray(args)) {
      const pt = applyMatrix(ctm, Number(args[0]), Number(args[1]));
      standaloneStart = pt;
      standaloneCurrent = pt;
    } else if (fn === OP_LINE_TO && Array.isArray(args)) {
      const pt = applyMatrix(ctm, Number(args[0]), Number(args[1]));
      if (standaloneCurrent) addSegment(standaloneCurrent, pt);
      standaloneCurrent = pt;
    } else if (fn === OP_CLOSE_PATH) {
      if (standaloneCurrent && standaloneStart) addSegment(standaloneCurrent, standaloneStart);
      standaloneCurrent = standaloneStart;
    } else if (fn === OP_RECTANGLE && Array.isArray(args)) {
      const x = Number(args[0]);
      const y = Number(args[1]);
      const w = Number(args[2]);
      const h = Number(args[3]);
      const p0 = applyMatrix(ctm, x, y);
      const p1 = applyMatrix(ctm, x + w, y);
      const p2 = applyMatrix(ctm, x + w, y + h);
      const p3 = applyMatrix(ctm, x, y + h);
      addSegment(p0, p1);
      addSegment(p1, p2);
      addSegment(p2, p3);
      addSegment(p3, p0);
    }
  }

  const segmentCoords = keepLongestSegments(collectedCoords, MAX_PDF_SEGMENTS);
  const segmentCount = segmentCoords.length / 4;
  // When the vertex or grid-cell budgets can run out, spend them on the longest segments first.
  const priority =
    segmentCount * 3 > MAX_PDF_VERTICES - MAX_PDF_INTERSECTIONS
      ? rankByLength(segmentCoords)
      : Uint32Array.from({ length: segmentCount }, (_, s) => s);

  // Extract interior segment-segment intersections using a bounded spatial hash grid.
  // They are found first so that endpoints cannot use up their share of the vertex budget.
  const hits: number[] = [];
  const seenHits = new Set<string>();
  if (segmentCount >= 2) {
    const grid = new Map<number, number[]>();
    let visits = 0;
    for (const s of priority) {
      if (visits >= MAX_INTERSECTION_CELL_VISITS) break;
      const base = s * 4;
      forEachCrossedCell(
        segmentCoords[base]!,
        segmentCoords[base + 1]!,
        segmentCoords[base + 2]!,
        segmentCoords[base + 3]!,
        (cx, cy) => {
          visits += 1;
          // Exact and collision-free: on-page cell coordinates are small and non-negative.
          const key = cx * 0x1_000_000 + cy;
          let cell = grid.get(key);
          if (!cell) {
            cell = [];
            grid.set(key, cell);
          }
          if (cell.length < MAX_INTERSECTION_CELL_SEGMENTS) cell.push(s);
        },
      );
    }
    for (const cell of grid.values()) {
      if (hits.length / 2 >= MAX_PDF_INTERSECTIONS) break;
      for (let i = 0; i < cell.length && hits.length / 2 < MAX_PDF_INTERSECTIONS; i += 1) {
        const a = cell[i]! * 4;
        for (let j = i + 1; j < cell.length && hits.length / 2 < MAX_PDF_INTERSECTIONS; j += 1) {
          const b = cell[j]! * 4;
          const hit = segmentIntersection(
            segmentCoords[a]!,
            segmentCoords[a + 1]!,
            segmentCoords[a + 2]!,
            segmentCoords[a + 3]!,
            segmentCoords[b]!,
            segmentCoords[b + 1]!,
            segmentCoords[b + 2]!,
            segmentCoords[b + 3]!,
          );
          if (!hit) continue;
          const key = quantizedKey(hit.x, hit.y);
          if (seenHits.has(key)) continue;
          seenHits.add(key);
          hits.push(hit.x, hit.y);
        }
      }
    }
  }

  const endpointLimit = MAX_PDF_VERTICES - hits.length / 2;
  for (const s of priority) {
    const base = s * 4;
    const x0 = segmentCoords[base]!;
    const y0 = segmentCoords[base + 1]!;
    const x1 = segmentCoords[base + 2]!;
    const y1 = segmentCoords[base + 3]!;
    addVertex(x0, y0, endpointLimit);
    addVertex(x1, y1, endpointLimit);
    if (Math.hypot(x1 - x0, y1 - y0) >= MIN_MIDPOINT_SEGMENT_LENGTH) {
      addVertex((x0 + x1) / 2, (y0 + y1) / 2, endpointLimit);
    }
  }
  for (let i = 0; i < curveCoords.length; i += 2) {
    addVertex(curveCoords[i]!, curveCoords[i + 1]!, endpointLimit);
  }
  for (let i = 0; i < hits.length; i += 2) {
    addVertex(hits[i]!, hits[i + 1]!, MAX_PDF_VERTICES);
  }

  return {
    vertices: new Float32Array(vertexCoords),
    segments: new Float32Array(segmentCoords),
  };
}

/** Converts compact extracted PDF geometry arrays into SnapTarget objects for snapping.ts. */
export function buildPdfSnapTargets(data: VectorSnapData): SnapTarget[] {
  const targets: SnapTarget[] = [];
  const { vertices, segments } = data;
  for (let i = 0, primitiveIndex = 0; i < vertices.length; i += 2, primitiveIndex += 1) {
    targets.push({
      kind: "vertex",
      measurementId: PDF_SNAP_MEASUREMENT_ID,
      measurementIndex: PDF_SNAP_MEASUREMENT_INDEX,
      primitiveIndex,
      point: { x: vertices[i]!, y: vertices[i + 1]! },
    });
  }
  const segBaseIndex = vertices.length / 2;
  for (let i = 0, index = 0; i < segments.length; i += 4, index += 1) {
    targets.push({
      kind: "segment",
      measurementId: PDF_SNAP_MEASUREMENT_ID,
      measurementIndex: PDF_SNAP_MEASUREMENT_INDEX,
      primitiveIndex: segBaseIndex + index,
      start: { x: segments[i]!, y: segments[i + 1]! },
      end: { x: segments[i + 2]!, y: segments[i + 3]! },
      // Prefer any eligible PDF endpoint, midpoint, or crossing over an edge within snap tolerance.
      endVertexIndex: -2,
    });
  }
  return targets;
}

type OptionalContentConfig = Awaited<ReturnType<PDFDocumentProxy["getOptionalContentConfig"]>>;

const OP_BEGIN_MARKED_CONTENT = 69;
const OP_BEGIN_MARKED_CONTENT_PROPS = 70;
const OP_END_MARKED_CONTENT = 71;
// What the PDF.js canvas skips in hidden content. Save, restore and transform still run there.
const HIDDEN_CONTENT_OPS = new Set([
  OP_CONSTRUCT_PATH,
  OP_MOVE_TO,
  OP_LINE_TO,
  OP_CLOSE_PATH,
  OP_RECTANGLE,
  OP_PAINT_FORM_XOBJECT_BEGIN,
  OP_PAINT_FORM_XOBJECT_END,
]);

/** Drops what the canvas would not paint because its optional content (layer) is hidden. */
async function removeHiddenContent(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  pdfDocument: PDFDocumentProxy | undefined,
): Promise<{ fnArray: readonly number[]; argsArray: readonly unknown[] }> {
  const unfiltered = { fnArray, argsArray };
  const hasLayers = fnArray.some(
    (fn, i) => fn === OP_BEGIN_MARKED_CONTENT_PROPS && (argsArray[i] as unknown[])[0] === "OC",
  );
  if (!hasLayers || !pdfDocument) return unfiltered;
  let config: OptionalContentConfig;
  try {
    // The same default configuration page.render() uses.
    config = await pdfDocument.getOptionalContentConfig({ intent: "display" });
  } catch {
    return unfiltered;
  }

  const visibleFns: number[] = [];
  const visibleArgs: unknown[] = [];
  const markedContent: boolean[] = [];
  let hiddenDepth = 0;
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i]!;
    if (fn === OP_BEGIN_MARKED_CONTENT || fn === OP_BEGIN_MARKED_CONTENT_PROPS) {
      const [tag, properties] = (argsArray[i] ?? []) as [unknown, unknown];
      const visible =
        fn === OP_BEGIN_MARKED_CONTENT ||
        tag !== "OC" ||
        config.isVisible(properties as Parameters<OptionalContentConfig["isVisible"]>[0]);
      markedContent.push(visible);
      if (!visible) hiddenDepth += 1;
    } else if (fn === OP_END_MARKED_CONTENT) {
      if (markedContent.pop() === false) hiddenDepth -= 1;
    } else if (hiddenDepth === 0 || !HIDDEN_CONTENT_OPS.has(fn)) {
      visibleFns.push(fn);
      visibleArgs.push(argsArray[i]);
    }
  }
  return { fnArray: visibleFns, argsArray: visibleArgs };
}

interface PageTargetsEntry {
  task: Promise<readonly SnapTarget[]>;
  pending: boolean;
}

const pageTargetsCache = new WeakMap<PDFPageProxy, Map<number, PageTargetsEntry>>();
// Least recently used first. Weak, so a closed document's pages stay collectable.
let recentPageTargets: { page: WeakRef<PDFPageProxy>; rotation: number }[] = [];

function markPageTargetsUsed(pdfPage: PDFPageProxy, rotation: number): void {
  recentPageTargets = recentPageTargets.filter((recent) => {
    const page = recent.page.deref();
    return page !== undefined && (page !== pdfPage || recent.rotation !== rotation);
  });
  recentPageTargets.push({ page: new WeakRef(pdfPage), rotation });
  trimPageTargetsCache();
}

/** Evicts the least recently used pages/rotations; running extractions are never dropped. */
function trimPageTargetsCache(): void {
  let excess = recentPageTargets.length - MAX_CACHED_PAGE_TARGETS;
  recentPageTargets = recentPageTargets.filter(({ page, rotation }) => {
    if (excess <= 0) return true;
    const pdfPage = page.deref();
    const byRotation = pdfPage && pageTargetsCache.get(pdfPage);
    if (byRotation?.get(rotation)?.pending) return true;
    byRotation?.delete(rotation);
    excess -= 1;
    return false;
  });
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<
  number,
  { resolve: (data: VectorSnapData) => void; reject: (error: unknown) => void }
>();

function runExtractionInWorker(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  viewportTransform: readonly number[],
  bounds: LogicalPageBounds,
): Promise<VectorSnapData> {
  if (typeof Worker === "undefined") {
    return Promise.resolve(
      extractVectorSnapGeometry(fnArray, argsArray, viewportTransform, bounds),
    );
  }
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL("./pdfVectorSnap.worker.ts", import.meta.url), {
      type: "module",
    });
    sharedWorker.addEventListener(
      "message",
      (event: MessageEvent<{ id: number; data: VectorSnapData }>) => {
        const pending = pendingRequests.get(event.data.id);
        if (!pending) return;
        pendingRequests.delete(event.data.id);
        pending.resolve(event.data.data);
      },
    );
    sharedWorker.addEventListener("error", (error) => {
      for (const pending of pendingRequests.values()) pending.reject(error);
      pendingRequests.clear();
      sharedWorker?.terminate();
      sharedWorker = null;
    });
  }
  const id = nextRequestId++;
  return new Promise<VectorSnapData>((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    // Keep only geometry-relevant operator entries so structured-clone to the worker stays tiny.
    const compactFns: number[] = [];
    const compactArgs: unknown[] = [];
    for (let i = 0; i < fnArray.length; i += 1) {
      const fn = fnArray[i]!;
      if (
        fn === OP_SAVE ||
        fn === OP_RESTORE ||
        fn === OP_TRANSFORM ||
        fn === OP_PAINT_FORM_XOBJECT_BEGIN ||
        fn === OP_PAINT_FORM_XOBJECT_END ||
        fn === OP_BEGIN_ANNOTATION ||
        fn === OP_END_ANNOTATION ||
        fn === OP_CONSTRUCT_PATH ||
        fn === OP_MOVE_TO ||
        fn === OP_LINE_TO ||
        fn === OP_CLOSE_PATH ||
        fn === OP_RECTANGLE
      ) {
        compactFns.push(fn);
        compactArgs.push(argsArray[i]);
      }
    }
    sharedWorker!.postMessage({
      id,
      fnArray: compactFns,
      argsArray: compactArgs,
      viewportTransform,
      bounds,
    });
  });
}

/** Lazily extracts and caches vector snap targets for a PDF page off the main thread. */
export function loadPageVectorSnapTargets(
  pdfPage: PDFPageProxy,
  bounds: LogicalPageBounds,
  pdfDocument?: PDFDocumentProxy,
): Promise<readonly SnapTarget[]> {
  if (typeof pdfPage.getOperatorList !== "function") return Promise.resolve([]);
  let byRotation = pageTargetsCache.get(pdfPage);
  if (!byRotation) {
    byRotation = new Map();
    pageTargetsCache.set(pdfPage, byRotation);
  }
  const existing = byRotation.get(bounds.rotation);
  if (existing) {
    markPageTargetsUsed(pdfPage, bounds.rotation);
    return existing.task;
  }

  const entry = { pending: true } as PageTargetsEntry;
  entry.task = Promise.resolve()
    .then(async () => {
      const operatorList = await pdfPage.getOperatorList();
      const { fnArray, argsArray } = await removeHiddenContent(
        operatorList.fnArray,
        operatorList.argsArray,
        pdfDocument,
      );
      const viewport = pdfPage.getViewport({ scale: 1, rotation: bounds.rotation });
      const data = await runExtractionInWorker(fnArray, argsArray, viewport.transform, bounds);
      return buildPdfSnapTargets(data);
    })
    .catch(() => {
      // Do not cache a failed extraction, so the next request tries again.
      byRotation.delete(bounds.rotation);
      return [] as readonly SnapTarget[];
    })
    .finally(() => {
      entry.pending = false;
      trimPageTargetsCache();
    });

  byRotation.set(bounds.rotation, entry);
  markPageTargetsUsed(pdfPage, bounds.rotation);
  return entry.task;
}
