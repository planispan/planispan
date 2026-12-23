/* @vitest-environment jsdom */
import { stylesheet } from "../../test/cssTestUtils";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptySession } from "../../app/sessionState";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import type { ClassificationDimension, PageCalibration, PathMeasurement } from "../../types/domain";
import { TakeoffWorkspace } from "./TakeoffWorkspace";
import { chooseSelectOption, selectOptionLabels } from "../../components/ui/selectTestUtils";

let container: HTMLDivElement;
let root: Root;

function fixture() {
  const session = createEmptySession({ name: "Plan.pdf", size: 1, lastModified: 1 }, 2);
  session.classificationCatalog.dimensions = [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [{ id: "old", name: "Old", archived: true }],
    },
  ];
  for (const page of Object.values(session.pages))
    page.calibrations = [
      {
        id: "scale",
        name: "Scale",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    ];
  const measurement = (id: string, overrides: Partial<PathMeasurement> = {}): PathMeasurement =>
    ({
      id,
      name: id,
      type: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      calibrationId: "scale",
      classificationValueIds: [],
      visible: true,
      ...overrides,
    }) as PathMeasurement;
  session.pages[1]!.measurements = [
    measurement("Visible", { classificationValueIds: ["old"] }),
    measurement("Missing", { calibrationId: "gone" }),
  ];
  session.pages[2]!.measurements = [
    measurement("Hidden", { visible: false, classificationValueIds: ["old"] }),
  ];
  return session;
}

function sourceRows() {
  return container.querySelectorAll('[aria-label="Source measurements"] li');
}

function button(label: string) {
  return container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}

const PROJECT = '[aria-label="Project totals"]';
const BREAKDOWN = '[aria-label="Breakdown"]';

function rowsOf(selector: string) {
  return Array.from(container.querySelectorAll(`${selector} dl > div`), (row) => [
    row.querySelector("dt")!.textContent,
    row.querySelector("dd")!.textContent,
  ]);
}

function breakdown() {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>(`${BREAKDOWN} li button`),
    (row) => row.getAttribute("aria-label"),
  );
}

/** One line per value, `lengths[i]` metres long, plus an unclassified one. */
function classified(lengths: number[], unclassified = 0) {
  const session = fixture();
  const values = lengths.map((_, index) => ({
    id: `v:${index}`,
    name: `Value ${index}`,
    archived: false,
    color: "#112233",
  }));
  session.classificationCatalog.dimensions = [
    { id: "trade", name: "Trade", archived: false, values },
  ];
  const line = (id: string, metres: number, valueIds: string[]): PathMeasurement => ({
    id,
    name: id,
    type: "line",
    points: [
      { x: 0, y: 0 },
      { x: metres * 10, y: 0 },
    ],
    calibrationId: "scale",
    classificationValueIds: valueIds,
    visible: true,
  });
  session.pages[1]!.measurements = lengths.map((metres, index) =>
    line(`m-${index}`, metres, [`v:${index}`]),
  );
  if (unclassified) session.pages[1]!.measurements.push(line("loose", unclassified, []));
  session.pages[2]!.measurements = [];
  return session;
}

function render(session = fixture(), blocked = false, onOpen = vi.fn(), onOpenStudio?: () => void) {
  act(() =>
    root.render(
      <TakeoffWorkspace
        pages={session.pages}
        catalog={session.classificationCatalog}
        displayUnit="m"
        decimalPlaces={2}
        areaDisplay="auto"
        pageLabelOverrides={{ 2: "Upper floor" }}
        sourcePageLabels={null}
        onOpenMeasurement={onOpen}
        onOpenStudio={onOpenStudio}
        navigationBlocked={blocked}
      />,
    ),
  );
  return onOpen;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  resetAppPreferences();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("TakeoffWorkspace", () => {
  it("shows project totals immediately with Count after physical quantities", () => {
    const session = fixture();
    session.pages[1]!.measurements = [
      {
        id: "line-1",
        name: "Wall",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        calibrationId: "scale",
        classificationValueIds: [],
        visible: true,
      },
      {
        id: "count-1",
        name: "Outlets",
        type: "count",
        calibrationId: null,
        points: [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
        ],
        classificationValueIds: [],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];
    render(session);

    expect(rowsOf(PROJECT)).toEqual([
      ["Length", "1.00 m"],
      ["Count", "2"],
    ]);
  });

  it("groups Count digits with the app's thousands separator", () => {
    const session = fixture();
    session.pages[1]!.measurements = [
      {
        id: "count-1",
        name: "Sprinklers",
        type: "count",
        calibrationId: null,
        points: Array.from({ length: 1200 }, (_, index) => ({ x: index, y: 0 })),
        classificationValueIds: [],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];
    render(session);
    expect(rowsOf(PROJECT)).toEqual([["Count", "1200"]]);

    act(() => setAppPreference("thousandsSeparator", "comma"));
    expect(rowsOf(PROJECT)).toEqual([["Count", "1,200"]]);
  });

  it("inspects excluded measurements, paginates large excluded lists, and removes notice after repair", () => {
    const session = fixture();
    const onOpen = render(session);
    expect(container.textContent).toContain("1 excluded from totals");

    act(() => button("Inspect excluded measurements").click());
    expect(sourceRows()).toHaveLength(1);
    expect(container.textContent).toContain("Assigned scale is missing.");
    act(() => button("Open Missing on page 1").click());
    expect(onOpen).toHaveBeenCalledWith(1, "Missing");

    session.pages[1]!.measurements[1]!.calibrationId = "scale";
    render(session);
    expect(container.textContent).not.toContain("excluded");
  });

  it("bounds large excluded source lists to 50 rows per page and disables navigation while editing", () => {
    const session = fixture();
    session.pages[1]!.measurements = Array.from({ length: 65 }, (_, index) => ({
      id: `m-${index}`,
      name: `Missing ${index}`,
      type: "line" as const,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      calibrationId: "gone",
      classificationValueIds: [],
      visible: true,
    }));
    session.pages[2]!.measurements = [];
    const onOpen = render(session, true);

    act(() => button("Inspect excluded measurements").click());
    expect(sourceRows()).toHaveLength(50);
    expect(container.textContent).toContain("1–50 of 65");
    expect(container.textContent).toContain(
      "Finish or cancel the current edit to open a measurement.",
    );

    const firstRow = button("Open Missing 0 on page 1");
    expect(firstRow.disabled).toBe(true);
    act(() => firstRow.click());
    expect(onOpen).not.toHaveBeenCalled();

    act(() => button("Next source measurements").click());
    expect(sourceRows()).toHaveLength(15);
    expect(container.textContent).toContain("51–65 of 65");
  });

  it("shows Not calculable when a total overflows", () => {
    const session = fixture();
    const huge: PageCalibration = {
      id: "huge",
      name: "Huge",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: Number.MAX_VALUE / 10,
    };
    session.pages[1]!.calibrations = [huge];
    session.pages[1]!.measurements = [
      {
        id: "big-a",
        name: "Big A",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
        ],
        calibrationId: "huge",
        classificationValueIds: [],
        visible: true,
      },
      {
        id: "big-b",
        name: "Big B",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
        ],
        calibrationId: "huge",
        classificationValueIds: [],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];
    render(session);
    expect(rowsOf(PROJECT)).toEqual([["Length", "Not calculable"]]);
  });

  it("puts cost first and derived quantities in the totals grid", () => {
    const session = fixture();
    session.classificationCatalog.dimensions = [
      {
        id: "trade",
        name: "Trade",
        archived: false,
        values: [{ id: "wall", name: "Wall", archived: false }],
      },
      {
        id: "finish",
        name: "Finish",
        archived: false,
        values: [{ id: "paint", name: "Paint", archived: false }],
      },
    ];
    session.pages[1]!.measurements = [
      {
        id: "w-1",
        name: "Wall 1",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        calibrationId: "scale",
        classificationValueIds: ["wall", "paint"],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];

    const props: ComponentProps<typeof TakeoffWorkspace> = {
      pages: session.pages,
      catalog: session.classificationCatalog,
      classificationRates: [
        {
          valueId: "wall",
          derivation: { source: "length", factorMm: 2700 },
          price: { amount: 20, unit: "m²", basis: "derived" },
        },
        {
          valueId: "paint",
          derivation: null,
          price: { amount: 5, unit: "m", basis: "length" },
        },
      ],
      currency: "EUR",
      displayUnit: "m",
      decimalPlaces: 2,
      areaDisplay: "auto",
      pageLabelOverrides: {},
      sourcePageLabels: null,
    };

    act(() => root.render(<TakeoffWorkspace {...props} />));
    expect(rowsOf(PROJECT)).toEqual([
      ["Cost", "590.00 EUR"],
      ["Length", "10.00 m"],
      ["Derived area", "27.00 m²"],
    ]);
    const cells = container.querySelectorAll(`${PROJECT} dl > div`);
    expect(Array.from(cells, (cell) => cell.hasAttribute("data-wide"))).toEqual([
      true,
      false,
      false,
    ]);
    expect(container.textContent).not.toContain("added together");
  });

  it("orders the grid as Area, Perimeter, Count and widens an odd last cell", () => {
    const session = fixture();
    session.pages[1]!.measurements = [
      {
        id: "count",
        name: "Outlets",
        type: "count",
        calibrationId: null,
        points: [{ x: 1, y: 1 }],
        classificationValueIds: [],
        visible: true,
      },
      {
        id: "room",
        name: "Room",
        type: "polygon",
        calibrationId: "scale",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
        ],
        classificationValueIds: [],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];
    render(session);
    expect(rowsOf(PROJECT).map(([label]) => label)).toEqual(["Area", "Perimeter", "Count"]);
    expect(container.querySelector(`${PROJECT} dl > div:last-child[data-wide]`)).not.toBeNull();
  });

  it("shows only the empty state in an empty project and triggers Open full workspace", () => {
    const session = createEmptySession({ name: "Empty.pdf", size: 1, lastModified: 1 }, 1);
    const onOpenStudio = vi.fn();
    render(session, false, vi.fn(), onOpenStudio);

    expect(container.textContent).toContain("No measurements yet");
    expect(container.querySelector("dl")).toBeNull();
    expect(container.textContent).not.toContain("Add classifications");

    act(() => button("Open full workspace").click());
    expect(onOpenStudio).toHaveBeenCalledWith("takeoff", undefined);
  });

  it("breaks totals down by size with Unclassified last and opens the studio", () => {
    const onOpenStudio = vi.fn();
    render(classified([1, 3, 2], 9), false, vi.fn(), onOpenStudio);

    expect(breakdown()).toEqual([
      "Value 1: 3.00 m",
      "Value 2: 2.00 m",
      "Value 0: 1.00 m",
      "Unclassified: 9.00 m",
    ]);

    act(() => button("Value 1: 3.00 m").click());
    expect(onOpenStudio).toHaveBeenLastCalledWith("takeoff", "trade");
    act(() => button("Manage classifications").click());
    expect(onOpenStudio).toHaveBeenLastCalledWith("classifications", "trade");
  });

  it("caps the breakdown at six rows and offers the rest in the full workspace", () => {
    const onOpenStudio = vi.fn();
    render(classified([1, 2, 3, 4, 5, 6, 7, 8]), false, vi.fn(), onOpenStudio);

    expect(breakdown()).toHaveLength(6);
    const more = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (candidate) => candidate.textContent === "2 more",
    )!;
    act(() => more.click());
    expect(onOpenStudio).toHaveBeenCalledWith("takeoff", "trade");
  });

  it("compares area ahead of length and omits values without it", () => {
    const session = classified([1, 2]);
    session.pages[1]!.measurements[0] = {
      ...(session.pages[1]!.measurements[0] as PathMeasurement),
      type: "polygon",
      calibrationId: "scale",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
    };
    render(session);
    expect(breakdown()).toEqual(["Value 0: 1.00 m²"]);
  });

  it("switches dimension, skips archived ones and falls back when the choice disappears", () => {
    const session = classified([1]);
    const [trade] = session.classificationCatalog.dimensions;
    const room = { id: "room", name: "Room", archived: false, values: [] };
    const old = { id: "old", name: "Old", archived: true, values: [] };
    const catalog = (dimensions: ClassificationDimension[]) => ({
      ...session,
      classificationCatalog: { dimensions },
    });
    render(catalog([trade!, room, old]));

    const select = container.querySelector<HTMLElement>("[data-select-trigger]")!;
    expect(selectOptionLabels(select)).toEqual(["Trade", "Room"]);
    chooseSelectOption(select, "Room");
    expect(breakdown()).toEqual(["Unclassified: 1.00 m"]);

    render(catalog([trade!, old]));
    expect(container.querySelector("[data-select-trigger]")).toBeNull();
    expect(container.querySelector(`${BREAKDOWN} h2`)!.textContent).toBe("Trade");
    expect(breakdown()).toEqual(["Value 0: 1.00 m"]);
  });

  it("offers only Add classifications when there are measurements but no dimensions", () => {
    const session = fixture();
    session.classificationCatalog.dimensions = [];
    const onOpenStudio = vi.fn();
    render(session, false, vi.fn(), onOpenStudio);

    expect(container.querySelector(BREAKDOWN)).toBeNull();
    const add = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (candidate) => candidate.textContent === "Add classifications",
    )!;
    act(() => add.click());
    expect(onOpenStudio).toHaveBeenCalledWith("classifications");
  });

  it("separates summary blocks cleanly", () => {
    const takeoffCss = stylesheet("TakeoffWorkspace.module.css");
    expect(takeoffCss.rule(".body")).toMatchObject({
      gap: "var(--space-8)",
      background: "var(--color-surface-viewer)",
    });
    expect(takeoffCss.rule(".block")).toMatchObject({
      "border-block": "var(--border-width) solid var(--color-divider)",
      background: "var(--color-surface-panel)",
    });
  });
});
