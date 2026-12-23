import { describe, expect, it } from "vitest";
import { deepFreeze } from "../test/deepFreeze";
import type { Point } from "../types/domain";
import { createEmptySession, sessionReducer, type AreaPiece } from "./sessionState";

const square = (x: number, y = 0, size = 10): Point[] => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
];

function fixture() {
  const session = createEmptySession({ name: "plan.pdf", size: 1, lastModified: 1 }, 2);
  const page = session.pages[1]!;
  page.calibrations = [
    {
      id: "scale",
      name: "Scale",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 100,
    },
  ];
  page.activeCalibrationId = "scale";
  const shared = { visible: true, calibrationId: "scale", classificationValueIds: [] };
  page.measurements = [
    { ...shared, id: "before", name: "Before", type: "line", points: square(0).slice(0, 2) },
    {
      ...shared,
      id: "room",
      name: "Room",
      type: "rectangle",
      points: square(0, 0, 100),
      cutouts: [{ type: "polygon", points: square(5) }],
      note: "Tiled",
      color: "#123456",
      labelOffset: { x: 3, y: 4 },
    },
    { ...shared, id: "after", name: "After", type: "line", points: square(0).slice(0, 2) },
  ];
  return deepFreeze({ session, error: null });
}

function replace(pieces: AreaPiece[], newIds: string[], id = "room") {
  const state = fixture();
  const result = sessionReducer(
    state,
    deepFreeze({ type: "REPLACE_AREA", pageNumber: 1, id, pieces, newIds }),
  );
  return { state, result };
}

describe("replacing an area with what a cutout leaves", () => {
  it("keeps the measurement and its place, and drops the cutouts that are gone", () => {
    const { result } = replace([{ type: "polygon", points: square(0, 0, 50) }], []);
    expect(result.error).toBeNull();
    const measurements = result.session!.pages[1]!.measurements;
    expect(measurements.map((item) => item.id)).toEqual(["before", "room", "after"]);
    expect(measurements[1]).toEqual({
      id: "room",
      name: "Room",
      type: "polygon",
      points: square(0, 0, 50),
      visible: true,
      calibrationId: "scale",
      classificationValueIds: [],
      note: "Tiled",
      color: "#123456",
      labelOffset: { x: 3, y: 4 },
    });
  });

  it("adds a measurement like the first for each other piece", () => {
    const hole = { type: "polygon" as const, points: square(62, 2, 5) };
    const { result } = replace(
      [
        { type: "polygon", points: square(0, 0, 40) },
        { type: "polygon", points: square(60, 0, 40), cutouts: [hole] },
      ],
      ["second"],
    );
    const measurements = result.session!.pages[1]!.measurements;
    expect(measurements.map((item) => item.id)).toEqual(["before", "room", "second", "after"]);
    expect(measurements[2]).toMatchObject({
      name: "Room (2)",
      note: "Tiled",
      color: "#123456",
      calibrationId: "scale",
      cutouts: [hole],
    });
    // The first label keeps its place; the new one starts at the default spot.
    expect(measurements[2]).not.toHaveProperty("labelOffset");
  });

  it("goes on counting when a piece is cut again", () => {
    const halves: AreaPiece[] = [
      { type: "polygon", points: square(0, 0, 40) },
      { type: "polygon", points: square(60, 0, 40) },
    ];
    const cut = (state: ReturnType<typeof fixture>, id: string, newId: string) =>
      sessionReducer(state, {
        type: "REPLACE_AREA",
        pageNumber: 1,
        id,
        pieces: halves,
        newIds: [newId],
      }) as ReturnType<typeof fixture>;
    const state = cut(cut(cut(fixture(), "room", "b"), "room", "c"), "b", "d");
    const names = state.session!.pages[1]!.measurements.map((item) => item.name);
    expect(names.filter((name) => name.startsWith("Room")).sort()).toEqual([
      "Room",
      "Room (2)",
      "Room (3)",
      "Room (4)",
    ]);
  });

  it.each([
    ["no pieces", [], [], "room", "Measurement IDs must be unique across the session."],
    [
      "a repeated id",
      [
        { type: "polygon", points: square(0) },
        { type: "polygon", points: square(20) },
      ],
      ["after"],
      "room",
      "Measurement IDs must be unique across the session.",
    ],
    [
      "a degenerate outline",
      [{ type: "polygon", points: square(0).slice(0, 2) }],
      [],
      "room",
      "This cutout leaves an area that cannot be drawn.",
    ],
    [
      "a measurement without area",
      [{ type: "polygon", points: square(0) }],
      [],
      "before",
      "The selected area measurement is no longer available.",
    ],
  ] as [string, AreaPiece[], string[], string, string][])(
    "rejects %s without touching the session",
    (_reason, pieces, newIds, id, error) => {
      const { state, result } = replace(pieces, newIds, id);
      expect(result.session).toBe(state.session);
      expect(result.error).toBe(error);
    },
  );
});
