import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { describe, expect, it, vi } from "vitest";
import type { LogicalPageBounds } from "../../types/domain";
import {
  buildPdfSnapTargets,
  extractVectorSnapGeometry,
  loadPageVectorSnapTargets,
  MAX_PDF_SEGMENTS,
} from "./pdfVectorSnap";
import { combineSnapTargets, resolveSnapCandidate } from "./snapping";

const BOUNDS: LogicalPageBounds = { width: 200, height: 100, rotation: 0 };
// Standard PDF.js viewport transform for 200x100 unrotated page: flips Y axis (y' = 100 - y).
const PDF_VIEWPORT_TRANSFORM = [1, 0, 0, -1, 0, 100] as const;

describe("extractVectorSnapGeometry", () => {
  it("extracts endpoints, midpoints, and segments from PDF.js v5 DrawOPS constructPath", () => {
    // Horizontal line from (10, 20) to (110, 20) in PDF space -> (10, 80) to (110, 80) in page space.
    const drawOps = new Float32Array([0, 10, 20, 1, 110, 20]);
    const data = extractVectorSnapGeometry(
      [91],
      [[20, [drawOps], null]],
      PDF_VIEWPORT_TRANSFORM,
      BOUNDS,
    );

    expect(Array.from(data.segments)).toEqual([10, 80, 110, 80]);
    // Endpoints (10, 80), (110, 80) and midpoint (60, 80).
    expect(Array.from(data.vertices)).toEqual([10, 80, 110, 80, 60, 80]);
  });

  it("tracks save/restore/transform graphics state and finds interior line crossings", () => {
    // Two crossing segments under a +10,+10 PDF translation:
    // Segment 1: (0, 50) -> (100, 50) shifted by (10, 10) => PDF (10, 60)->(110, 60) => page (10, 40)->(110, 40)
    // Segment 2: (50, 0) -> (50, 100) without shift => page (50, 100)->(50, 0)
    // Crossing at page (50, 40).
    const hLine = new Float32Array([0, 0, 50, 1, 100, 50]);
    const vLine = new Float32Array([0, 50, 0, 1, 50, 100]);
    const data = extractVectorSnapGeometry(
      [10, 12, 91, 11, 91],
      [[], [1, 0, 0, 1, 10, 10], [20, [hLine], null], [], [20, [vLine], null]],
      PDF_VIEWPORT_TRANSFORM,
      BOUNDS,
    );

    const targets = buildPdfSnapTargets(data);
    const hit = resolveSnapCandidate({ x: 50.5, y: 40.5 }, 1, targets, BOUNDS);
    expect(hit).not.toBeNull();
    expect(hit!.target.kind).toBe("vertex");
    expect(hit!.point.x).toBeCloseTo(50, 4);
    expect(hit!.point.y).toBeCloseTo(40, 4);
  });

  it("ignores clip-only endPath operators and caps dense CAD pages cleanly", () => {
    const clipped = new Float32Array([0, 0, 0, 1, 100, 0]);
    const empty = extractVectorSnapGeometry(
      [91],
      [[28, [clipped], null]],
      PDF_VIEWPORT_TRANSFORM,
      BOUNDS,
    );
    expect(empty.segments.length).toBe(0);

    const fns: number[] = [];
    const args: unknown[] = [];
    for (let i = 0; i < MAX_PDF_SEGMENTS + 500; i += 1) {
      fns.push(91);
      args.push([20, [new Float32Array([0, 10, 10 + (i % 80), 1, 50, 10 + (i % 80)])], null]);
    }
    const capped = extractVectorSnapGeometry(fns, args, PDF_VIEWPORT_TRANSFORM, BOUNDS);
    expect(capped.segments.length / 4).toBeLessThanOrEqual(MAX_PDF_SEGMENTS);
  });

  it("lets real measurement targets win exact ties over PDF vector targets", () => {
    const drawOps = new Float32Array([0, 20, 20, 1, 100, 20]);
    const pdfTargets = buildPdfSnapTargets(
      extractVectorSnapGeometry([91], [[20, [drawOps], null]], PDF_VIEWPORT_TRANSFORM, BOUNDS),
    );
    const measurementTargets = [
      {
        kind: "vertex" as const,
        measurementId: "m-1",
        measurementIndex: 0,
        primitiveIndex: 0,
        point: { x: 20, y: 80 },
      },
    ];
    const combined = combineSnapTargets(measurementTargets, pdfTargets, true);
    const match = resolveSnapCandidate({ x: 20, y: 80 }, 1, combined, BOUNDS);
    expect(match?.target.measurementId).toBe("m-1");
  });
});

describe("dense plans", () => {
  const bounds: LogicalPageBounds = { width: 2000, height: 2000, rotation: 0 };
  const viewport = [1, 0, 0, 1, 0, 0];
  const path = (...ops: number[]) => [20, [new Float32Array(ops)], null];
  const extract = (args: unknown[]) =>
    extractVectorSnapGeometry(
      args.map(() => 91),
      args,
      viewport,
      bounds,
    );

  it("keeps snap on walls drawn after tens of thousands of hatch strokes", () => {
    const hatch = Array.from({ length: 40_000 }, (_, i) => {
      const x = (i % 400) * 4;
      const y = Math.floor(i / 400) * 6;
      return path(0, x, y, 1, x + 3, y + 3);
    });
    const data = extract([
      ...hatch,
      path(0, 101, 901, 1, 901, 901),
      path(0, 503, 701, 1, 503, 1101),
    ]);

    expect(data.segments.length / 4).toBe(MAX_PDF_SEGMENTS);
    expect(Array.from(data.segments.slice(-8))).toEqual([101, 901, 901, 901, 503, 701, 503, 1101]);
    const targets = buildPdfSnapTargets(data);
    // Endpoint, midpoint and crossing of the walls.
    for (const point of [
      { x: 901, y: 901 },
      { x: 501, y: 901 },
      { x: 503, y: 901 },
    ]) {
      expect(resolveSnapCandidate(point, 8, targets, bounds)).toMatchObject({
        point,
        target: { kind: "vertex" },
      });
    }
  });

  it.each([
    [
      "horizontal and vertical",
      [0, 0, 1000, 1, 3000, 1000],
      [0, 700, 0, 1, 700, 2900],
      [700, 1000],
    ],
    ["diagonal", [0, 0, 0, 1, 1600, 1600], [0, 0, 900, 1, 1800, 0], [600, 600]],
  ])("finds the crossing of long %s lines", (_name, first, second, expected) => {
    const data = extractVectorSnapGeometry([91, 91], [path(...first), path(...second)], viewport, {
      width: 4000,
      height: 4000,
      rotation: 0,
    });
    expect(Array.from(data.vertices.slice(-2))).toEqual(expected);
  });

  it("finds every crossing a brute-force scan finds, on cell borders too", () => {
    let seed = 0x51ab;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const anywhere = () => random() * 2000;
    const onBorder = () => Math.floor(random() * 51) * 40;
    const lines = [
      ...Array.from({ length: 40 }, () => [anywhere(), anywhere(), anywhere(), anywhere()]),
      // Long diagonals through cell corners, and axis lines running along cell borders.
      ...Array.from({ length: 6 }, () => {
        const x = Math.floor(random() * 20) * 40;
        return [x, 0, x + 1200, 1200];
      }),
      ...Array.from({ length: 6 }, () => {
        const y = onBorder();
        return [onBorder() / 4, y, 1500 + onBorder() / 4, y];
      }),
      ...Array.from({ length: 6 }, () => {
        const x = onBorder();
        return [x, onBorder() / 4, x, 1500 + onBorder() / 4];
      }),
    ];
    const data = extract(lines.map(([x0, y0, x1, y1]) => path(0, x0!, y0!, 1, x1!, y1!)));
    const found = Array.from({ length: data.vertices.length / 2 }, (_, i) => ({
      x: data.vertices[2 * i]!,
      y: data.vertices[2 * i + 1]!,
    }));

    const missing: number[][] = [];
    let crossings = 0;
    lines.forEach(([ax, ay, bx, by], i) => {
      for (const [cx, cy, dx, dy] of lines.slice(i + 1)) {
        const denom = (bx! - ax!) * (dy! - cy!) - (by! - ay!) * (dx! - cx!);
        if (Math.abs(denom) < 1e-6) continue;
        const t = ((cx! - ax!) * (dy! - cy!) - (cy! - ay!) * (dx! - cx!)) / denom;
        const u = ((cx! - ax!) * (by! - ay!) - (cy! - ay!) * (bx! - ax!)) / denom;
        if (t <= 1e-3 || t >= 1 - 1e-3 || u <= 1e-3 || u >= 1 - 1e-3) continue;
        const x = ax! + t * (bx! - ax!);
        const y = ay! + t * (by! - ay!);
        crossings += 1;
        // Vertices share a 0.1 grid, so a coincident one stands in for the crossing.
        if (!found.some((p) => Math.hypot(p.x - x, p.y - y) < 0.15)) missing.push([x, y]);
      }
    });
    expect(crossings).toBeGreaterThan(300);
    expect(missing).toEqual([]);
  });

  it("drops exact duplicate segments in either direction", () => {
    const data = extract([
      path(0, 10, 10, 1, 90, 10),
      path(0, 10, 10, 1, 90, 10),
      path(0, 90, 10.01, 1, 10, 10),
      path(0, 10, 20, 1, 90, 20),
    ]);
    expect(data.segments.length / 4).toBe(2);
  });

  it("adds curve ends after segment vertices", () => {
    const data = extract([path(0, 500, 500, 2, 0, 0, 0, 0, 600, 500), path(0, 10, 10, 1, 14, 10)]);
    expect(Array.from(data.vertices)).toEqual([10, 10, 14, 10, 500, 500, 600, 500]);
  });
});

describe("page targets cache", () => {
  const bounds: LogicalPageBounds = { width: 600, height: 600, rotation: 0 };
  const operatorList = {
    fnArray: [91],
    argsArray: [[20, [new Float32Array([0, 10, 10, 1, 90, 10])], null]],
  };
  const fakePage = (getOperatorList: () => Promise<unknown> = async () => operatorList) => {
    const spy = vi.fn(getOperatorList);
    const page = {
      getOperatorList: spy,
      getViewport: () => ({ transform: [1, 0, 0, -1, 0, 600] }),
    } as unknown as PDFPageProxy;
    return { page, spy };
  };
  const load = (page: PDFPageProxy, rotation: 0 | 90 = 0) =>
    loadPageVectorSnapTargets(page, { ...bounds, rotation });

  it("keeps only the three most recently used pages and rotations", async () => {
    const [a, b, c] = [fakePage(), fakePage(), fakePage()];
    const first = await load(a.page);
    await load(b.page);
    await load(c.page);
    expect(await load(a.page)).toBe(first);
    await load(a.page, 90); // Evicts b, the least recently used.

    expect(await load(a.page)).toBe(first);
    await load(c.page);
    expect(c.spy).toHaveBeenCalledTimes(1);
    await load(b.page);
    expect(b.spy).toHaveBeenCalledTimes(2);
  });

  it("does not drop an extraction that is still running", async () => {
    let finish!: (value: unknown) => void;
    const slow = fakePage(() => new Promise((resolve) => (finish = resolve)));
    const running = load(slow.page);
    for (let i = 0; i < 4; i += 1) await load(fakePage().page);

    expect(load(slow.page)).toBe(running);
    finish(operatorList);
    expect((await running).length).toBeGreaterThan(0);
    expect(slow.spy).toHaveBeenCalledTimes(1);
  });
});

describe("form XObjects and annotations", () => {
  const bounds: LogicalPageBounds = { width: 600, height: 600, rotation: 0 };
  const viewport = [1, 0, 0, -1, 0, 600] as const;
  const line = (x0: number, y0: number, x1: number, y1: number) => [
    20,
    [new Float32Array([0, x0, y0, 1, x1, y1])],
    null,
  ];
  const formMatrix = new Float32Array([1, 0, 0, 1, 300, 200]);
  const extract = (ops: [number, unknown][]) =>
    Array.from(
      extractVectorSnapGeometry(
        ops.map(([fn]) => fn),
        ops.map(([, args]) => args),
        viewport,
        bounds,
      ).segments,
    );

  it("applies the form matrix and drops the form's cm when it ends", () => {
    expect(
      extract([
        [74, [formMatrix, null]],
        [91, line(10, 10, 90, 10)],
        [12, [1, 0, 0, 1, 50, 50]],
        [75, []],
        [91, line(100, 100, 200, 100)],
      ]),
    ).toEqual([310, 390, 390, 390, 100, 500, 200, 500]);
  });

  it("composes nested forms and restores each level", () => {
    expect(
      extract([
        [74, [formMatrix, null]],
        [74, [[2, 0, 0, 2, 0, 0], null]],
        [91, line(10, 10, 20, 10)],
        [75, []],
        [91, line(10, 10, 20, 10)],
        [75, []],
        [91, line(10, 10, 20, 10)],
      ]),
    ).toEqual([320, 380, 340, 380, 310, 390, 320, 390, 10, 590, 20, 590]);
  });

  it.each([
    ["extra save", 10],
    ["extra restore", 11],
  ])("restores the outer state after an unbalanced form (%s)", (_name, op) => {
    expect(
      extract([
        [10, []],
        [12, [1, 0, 0, 1, 0, 100]],
        [74, [formMatrix, null]],
        [op, []],
        [12, [1, 0, 0, 1, 50, 50]],
        [75, []],
        [91, line(10, 10, 20, 10)],
        [11, []],
        [91, line(10, 10, 20, 10)],
      ]),
    ).toEqual([10, 490, 20, 490, 10, 590, 20, 590]);
  });

  it("keeps the current matrix for a form without one", () => {
    expect(
      extract([
        [74, [null, null]],
        [91, line(10, 10, 20, 10)],
        [75, []],
      ]),
    ).toEqual([10, 590, 20, 590]);
  });

  it("places annotation content from the viewport and restores it afterwards", () => {
    expect(
      extract([
        [12, [1, 0, 0, 1, 50, 50]],
        [80, ["1R", [0, 0, 0, 0], [2, 0, 0, 2, 100, 100], [1, 0, 0, 1, 5, 5], false]],
        [91, line(0, 0, 10, 0)],
        [81, []],
        [91, line(10, 10, 20, 10)],
      ]),
    ).toEqual([110, 490, 130, 490, 10, 590, 20, 590]);
  });

  it("sends form and annotation operators to the worker", async () => {
    const posted: { fnArray: number[] }[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        private reply?: (event: unknown) => void;
        addEventListener(type: string, listener: (event: unknown) => void) {
          if (type === "message") this.reply = listener;
        }
        postMessage(message: { id: number; fnArray: number[] }) {
          posted.push(message);
          const data = { vertices: new Float32Array(), segments: new Float32Array() };
          queueMicrotask(() => this.reply?.({ data: { id: message.id, data } }));
        }
      },
    );
    try {
      const page = {
        getOperatorList: async () => ({ fnArray: [74, 75, 80, 81, 1], argsArray: [] }),
        getViewport: () => ({ transform: viewport }),
      } as unknown as PDFPageProxy;
      await loadPageVectorSnapTargets(page, bounds);
      expect(posted[0]!.fnArray).toEqual([74, 75, 80, 81]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("matches PDF.js operator lists for a generated form and annotation", async () => {
    const source = await PDFDocument.create();
    const sheet = source.addPage([600, 600]);
    const { context } = source;
    const form = context.register(
      context.stream("1 0 0 1 0 0 cm 10 10 m 90 10 l S 1 0 0 1 50 50 cm", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 100, 100],
        Matrix: [1, 0, 0, 1, 300, 200],
      }),
    );
    sheet.node.setXObject(PDFName.of("Fm"), form);
    sheet.node.addContentStream(
      context.register(context.stream("q /Fm Do Q /Fm Do 100 100 m 200 100 l S")),
    );
    const appearance = context.register(
      context.stream("0 0 m 40 0 l S", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 40, 40],
      }),
    );
    sheet.node.addAnnot(
      context.register(
        context.obj({
          Type: "Annot",
          Subtype: "Stamp",
          Rect: [400, 400, 480, 480],
          AP: { N: appearance },
        }),
      ),
    );
    const task = getDocument({ data: await source.save() });
    try {
      const page = await (await task.promise).getPage(1);
      const targets = await loadPageVectorSnapTargets(page as unknown as PDFPageProxy, bounds);
      const segments = targets.flatMap((target) =>
        target.kind === "segment"
          ? [[target.start.x, target.start.y, target.end.x, target.end.y]]
          : [],
      );
      expect(segments).toEqual([
        // The form is painted twice in the same place; the exact duplicate is dropped.
        [310, 390, 390, 390],
        [100, 500, 200, 500],
        [400, 200, 480, 200],
      ]);
    } finally {
      await task.destroy();
    }
  });
});

describe("loadPageVectorSnapTargets", () => {
  const bounds: LogicalPageBounds = { width: 600, height: 600, rotation: 0 };
  const transform = [1, 0, 0, -1, 0, 600];
  const line = (y: number) => [20, [new Float32Array([0, 10, y, 1, 90, y])], null];
  const segments = async (page: PDFPageProxy, pdfDocument?: PDFDocumentProxy) =>
    (await loadPageVectorSnapTargets(page, bounds, pdfDocument)).flatMap((target) =>
      target.kind === "segment"
        ? [[target.start.x, target.start.y, target.end.x, target.end.y]]
        : [],
    );
  const fakePage = (ops: [number, unknown][]) =>
    ({
      getOperatorList: async () => ({
        fnArray: ops.map(([fn]) => fn),
        argsArray: ops.map(([, args]) => args),
      }),
      getViewport: () => ({ transform }),
    }) as unknown as PDFPageProxy;
  const fakeDocument = (getOptionalContentConfig: () => Promise<unknown>) =>
    ({ getOptionalContentConfig }) as unknown as PDFDocumentProxy;

  it("skips layers that PDF.js hides in a generated PDF", async () => {
    const source = await PDFDocument.create();
    const sheet = source.addPage([600, 600]);
    const { context } = source;
    const layer = (name: string) =>
      context.register(context.obj({ Type: "OCG", Name: PDFString.of(name) }));
    const on = layer("on");
    const off = layer("off");
    source.catalog.set(
      PDFName.of("OCProperties"),
      context.obj({ OCGs: [on, off], D: { OFF: [off] } }),
    );
    sheet.node
      .normalizedEntries()
      .Resources.set(PDFName.of("Properties"), context.obj({ On: on, Off: off }));
    const form = context.register(
      context.stream("10 40 m 90 40 l S", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 600, 600],
        OC: off,
      }),
    );
    sheet.node.setXObject(PDFName.of("Fm"), form);
    sheet.node.addContentStream(
      context.register(
        context.stream(
          [
            "/OC /On BDC 10 10 m 90 10 l S EMC",
            "/OC /Off BDC /Tag BMC 10 20 m 90 20 l S EMC 10 30 m 90 30 l S EMC",
            "/Fm Do",
            "10 50 m 90 50 l S",
          ].join("\n"),
        ),
      ),
    );
    const task = getDocument({ data: await source.save() });
    try {
      const pdfDocument = (await task.promise) as unknown as PDFDocumentProxy;
      const page = await pdfDocument.getPage(1);
      expect(await segments(page, pdfDocument)).toEqual([
        [10, 590, 90, 590],
        [10, 550, 90, 550],
      ]);
    } finally {
      await task.destroy();
    }
  });

  it("keeps graphics state operators from hidden content, like the canvas", async () => {
    const page = fakePage([
      [70, ["OC", { type: "OCG", id: "off" }]],
      [10, null],
      [12, [1, 0, 0, 1, 0, 100]],
      [91, line(10)],
      [71, null],
      [91, line(20)],
      [11, null],
    ]);
    const config = async () => ({ isVisible: () => false });
    expect(await segments(page, fakeDocument(config))).toEqual([[10, 480, 90, 480]]);
  });

  it("treats everything as visible when the layer configuration fails", async () => {
    const page = fakePage([
      [70, ["OC", { type: "OCG", id: "off" }]],
      [91, line(10)],
      [71, null],
    ]);
    const failing = fakeDocument(() => Promise.reject(new Error("no config")));
    expect(await segments(page, failing)).toEqual([[10, 590, 90, 590]]);
  });

  it("does not load the layer configuration for a page without layers", async () => {
    const getConfig = vi.fn();
    await segments(fakePage([[91, line(10)]]), fakeDocument(getConfig));
    expect(getConfig).not.toHaveBeenCalled();
  });

  it("extracts again after a failed extraction", async () => {
    const page = fakePage([[91, line(10)]]);
    const getOperatorList = vi
      .spyOn(page, "getOperatorList")
      .mockRejectedValueOnce(new Error("transient"));
    expect(await segments(page)).toEqual([]);
    expect(await segments(page)).toEqual([[10, 590, 90, 590]]);
    expect(await segments(page)).toEqual([[10, 590, 90, 590]]);
    expect(getOperatorList).toHaveBeenCalledTimes(2);
  });
});
