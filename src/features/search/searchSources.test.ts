import { beforeEach, describe, expect, it, vi } from "vitest";
import { performanceSession } from "../../performance/fixtures";
import type { CurrentSession } from "../../types/domain";
import { ACTION_IDS } from "../../utils/shortcuts/bindings";
import { resetMarkupState, setMarkupState } from "../markups/markupStore";
import { actionBlockedReason, type ActionState } from "./openSearchTarget";
import { searchEntries } from "./searchIndex";
import { buildSearchEntries, measurementDetail, type SearchSources } from "./searchSources";

function planSession(): CurrentSession {
  const session = performanceSession(4);
  session.pageCount = 3;
  session.pageLabelOverrides = { 2: "A-102" };
  session.pages[2] = {
    ...session.pages[1]!,
    pageNumber: 2,
    calibrations: [],
    activeCalibrationId: null,
    measurements: [
      {
        id: "doors",
        name: "Doors",
        type: "count",
        calibrationId: null,
        points: [{ x: 1, y: 1 }],
        itemNames: ["Main entrance"],
        classificationValueIds: [],
        visible: false,
      },
    ],
    markups: [
      {
        id: "note",
        type: "text",
        points: [{ x: 1, y: 1 }],
        color: "#d92d20",
        size: 12,
        text: "Check\nthe beam",
      },
      { id: "arrow", type: "arrow", points: [], color: "#d92d20", size: 12 },
    ],
  };
  return session;
}

const state = (overrides: Partial<ActionState> = {}): ActionState => ({
  session: planSession(),
  activeTool: "select",
  selectedMeasurementIds: [],
  canUndo: false,
  canRedo: false,
  canPaste: false,
  toolAvailability: {},
  selectionBlocked: {},
  ...overrides,
});

const sources = (overrides: Partial<SearchSources> = {}): SearchSources => ({
  sourcePageLabels: null,
  projects: [],
  activeProjectId: null,
  commands: [{ id: "open-pdf", title: "Open PDF", run: vi.fn() }],
  state: state(),
  ...overrides,
});

const find = (query: string, input = sources()) =>
  searchEntries(buildSearchEntries(input), query)[0]?.entries[0];

beforeEach(resetMarkupState);

describe("buildSearchEntries", () => {
  it("finds something of every kind", () => {
    const input = sources({
      projects: [
        {
          id: "p1",
          name: "Orchard house",
          pageCount: 6,
          savedAt: 1,
          isCurrent: false,
          pdfAvailable: true,
        },
      ],
    });
    expect(find("polyline", input)?.target).toEqual({ type: "action", action: "tool.polyline" });
    expect(find("open pdf", input)?.target.type).toBe("command");
    expect(find("medicion 3", input)?.target).toEqual({
      type: "measurement",
      pageNumber: 1,
      id: "m-3",
    });
    expect(find("a-102", input)?.target).toEqual({ type: "page", pageNumber: 2 });
    expect(find("escala", input)?.target).toMatchObject({ type: "scale", id: "scale" });
    expect(find("trade 7", input)?.target).toEqual({
      type: "classification",
      dimensionId: "trade",
    });
    expect(find("the beam", input)).toMatchObject({
      title: "Check the beam",
      detail: "Text · Page 2 · A-102",
      target: { type: "markup", pageNumber: 2, id: "note" },
    });
    expect(find("orchard", input)?.target).toEqual({ type: "project", projectId: "p1" });
    expect(find("autosave delay", input)?.target).toEqual({
      type: "setting",
      section: "performance",
      label: "Autosave delay",
    });
    expect(find("guide rates", input)?.target).toEqual({ type: "help", topic: "rates" });
  });

  it("does not offer a markup while its layer is hidden", () => {
    const session = planSession();
    session.settings = { ...session.settings, showMeasurements: false };
    const hidden = find("the beam", sources({ state: state({ session }) }));
    expect(hidden?.unavailable).toBe("Turn on View → Measurements first");
  });

  it("finds a count by the name of one of its items", () => {
    expect(find("entrance")?.title).toBe("Doors");
  });

  it("gives every result its own id", () => {
    const ids = buildSearchEntries(sources()).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("lists every action but the search itself", () => {
    const actions = buildSearchEntries(sources()).flatMap(({ target }) =>
      target.type === "action" ? [target.action] : [],
    );
    expect(actions.sort()).toEqual(ACTION_IDS.filter((id) => id !== "app.search").sort());
  });

  it("puts the measurements of the open page first", () => {
    const session = planSession();
    session.currentPage = 2;
    const first = buildSearchEntries(sources({ state: state({ session }) })).find(
      ({ kind }) => kind === "measurement",
    );
    expect(first?.title).toBe("Doors");
  });

  it("writes again only the measurement that changed", () => {
    const session = planSession();
    const measurements = (from: CurrentSession) =>
      buildSearchEntries(sources({ state: state({ session: from }) })).filter(
        ({ kind }) => kind === "measurement",
      );
    const before = measurements(session);
    const page = session.pages[1]!;
    const edited = {
      ...session,
      pages: {
        ...session.pages,
        1: {
          ...page,
          measurements: page.measurements.map((one) =>
            one.id === "m-1" ? { ...one, name: "Beam" } : one,
          ),
        },
      },
    };
    const after = measurements(edited);
    expect(after.map((one, at) => one === before[at])).toEqual([true, false, true, true, true]);
    expect(after[1]!.title).toBe("Beam");
  });

  it("without a plan offers what works without one, opening a PDF first", () => {
    const entries = buildSearchEntries(sources({ state: state({ session: null }) }));
    expect(entries.some(({ kind }) => kind === "measurement" || kind === "page")).toBe(false);
    const [actions] = searchEntries(entries, "");
    expect(actions!.entries.filter((one) => !one.unavailable).map(({ title }) => title)).toEqual([
      "Open PDF",
      "Projects",
      "Settings",
      "Toggle theme",
      "Help",
    ]);
    const settings = entries.filter(({ kind, unavailable }) => kind === "setting" && unavailable);
    expect(new Set(settings.map(({ target }) => "section" in target && target.section))).toEqual(
      new Set(["view", "filters"]),
    );
  });

  it("says why a project cannot be opened", () => {
    const project = { id: "p", name: "Old", savedAt: 1, isCurrent: false };
    const reason = (pageCount: number | null, pdfAvailable: boolean) =>
      find("old", sources({ projects: [{ ...project, pageCount, pdfAvailable }] }))?.unavailable;
    expect(reason(2, true)).toBeUndefined();
    expect(reason(2, false)).toBe("PDF unavailable");
    expect(reason(null, true)).toBe("This version cannot read it");
  });
});

describe("measurementDetail", () => {
  it("shows the value, the page and whether it is hidden", () => {
    const session = planSession();
    expect(measurementDetail(session, null, 1, "m-0")).toMatch(/ m · Page 1$/);
    expect(measurementDetail(session, null, 2, "doors")).toMatch(/ · Page A-102 · Hidden$/);
    expect(measurementDetail(session, null, 9, "gone")).toBe("");
  });
});

describe("actionBlockedReason", () => {
  it("asks for a plan first, except for what works without one", () => {
    const empty = state({ session: null });
    expect(actionBlockedReason("tool.line", empty)).toBe("Open a plan first");
    expect(actionBlockedReason("app.settings", empty)).toBeNull();
  });

  it("follows the selection", () => {
    const none = state();
    const line = state({ selectedMeasurementIds: ["m-0"] });
    expect(actionBlockedReason("edit.duplicate", none)).toMatch(/^Select a measurement/);
    expect(actionBlockedReason("edit.duplicate", line)).toBeNull();
    expect(actionBlockedReason("measurement.toggleDetails", line)).toBeNull();
    expect(actionBlockedReason("area.subtract", line)).toBe("Select an area first");
    // The key only works for several: one is hidden from its row.
    expect(actionBlockedReason("measurement.toggleVisibility", line)).toMatch(/^Select two/);
    const both = state({ selectedMeasurementIds: ["m-0", "m-1"] });
    expect(actionBlockedReason("measurement.toggleVisibility", both)).toBeNull();
    expect(actionBlockedReason("edit.rename", both)).toMatch(/^Select one/);
    expect(actionBlockedReason("edit.rename", line)).toBeNull();
    expect(actionBlockedReason("count.addItems", line)).toBe("Select a count first");
    expect(actionBlockedReason("markup.sendToBack", line)).toBe("Select a markup first");
    setMarkupState({ selectedIds: ["note"] });
    expect(actionBlockedReason("markup.sendToBack", none)).toBeNull();
    expect(actionBlockedReason("edit.delete", none)).toBeNull();
  });

  it("renames texts and callouts but no other markup", () => {
    const session = planSession();
    session.currentPage = 2;
    setMarkupState({ selectedIds: ["arrow"] });
    expect(actionBlockedReason("edit.rename", state({ session }))).toMatch(/^Select one/);
    setMarkupState({ selectedIds: ["note"] });
    expect(actionBlockedReason("edit.rename", state({ session }))).toBeNull();
  });

  it("gives the reason of the button of the selected measurement", () => {
    const blocked = state({
      selectedMeasurementIds: ["m-0"],
      selectionBlocked: { "edit.duplicate": "Not now" },
    });
    expect(actionBlockedReason("edit.duplicate", blocked)).toBe("Not now");
    setMarkupState({ selectedIds: ["note"] });
    expect(
      actionBlockedReason("edit.duplicate", { ...blocked, selectedMeasurementIds: [] }),
    ).toBeNull();
  });

  it("follows the history, the clipboard, the page, the scale and the tools", () => {
    const now = state({
      toolAvailability: { line: { enabled: false, disabledReason: "Add a scale first" } },
    });
    expect(actionBlockedReason("edit.undo", now)).toBe("Nothing to undo");
    expect(actionBlockedReason("edit.undo", { ...now, canUndo: true })).toBeNull();
    expect(actionBlockedReason("edit.paste", now)).toBe("Nothing copied yet");
    expect(actionBlockedReason("page.previous", now)).toBe("This is the first page");
    expect(actionBlockedReason("page.next", now)).toBeNull();
    expect(actionBlockedReason("scale.check", now)).toBeNull();
    expect(actionBlockedReason("tool.line", now)).toBe("Add a scale first");
    expect(actionBlockedReason("tool.select", now)).toBeNull();
  });
});
