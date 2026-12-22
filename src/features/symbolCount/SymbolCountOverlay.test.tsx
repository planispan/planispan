/* @vitest-environment jsdom */

import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../app/themeState";
import { useWorkspaceState, WorkspaceProvider } from "../../app/workspaceState";
import { chooseSelectOption } from "../../components/ui/selectTestUtils";
import { stubMatchMedia } from "../../test/domTestUtils";
import type { PageState, Tool } from "../../types/domain";
import type { LoadedPageData } from "../viewer/pdfViewerRaster";
import { SymbolCountBar } from "./SymbolCountBar";
import { SYMBOL_COUNT_PAGE_PROBLEM, SymbolCountOverlay } from "./SymbolCountOverlay";
import { stopSymbolCount, symbolCountSession } from "./symbolCountSession";
import { getSymbolCount, startSymbolCount, useSymbolCount } from "./symbolCountStore";
import type { SymbolSearchCallbacks } from "./symbolSearch";

const mocks = vi.hoisted(() => ({
  renderPageGray: vi.fn(),
  createSymbolSearch: vi.fn(),
  updateMeasurement: vi.fn(),
}));

vi.mock("./pageRaster", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pageRaster")>()),
  renderPageGray: mocks.renderPageGray,
}));

vi.mock("./symbolSearch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./symbolSearch")>()),
  createSymbolSearch: mocks.createSymbolSearch,
}));

vi.mock("../../app/sessionState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/sessionState")>()),
  useSessionState: () => ({ updateMeasurement: mocks.updateMeasurement }),
}));

let root: Root;
let container: HTMLDivElement;
let host: HTMLDivElement;
let callbacks: SymbolSearchCallbacks | null = null;
const workerSearch = vi.fn();
const workerTerminate = vi.fn();
const completePath = vi.fn(() => true);

const pageData: LoadedPageData = {
  document: {} as PDFDocumentProxy,
  pageNumber: 1,
  pdfPage: {} as PDFPageProxy,
  bounds: { width: 200, height: 200, rotation: 0 },
};

const pageState: PageState = {
  pageNumber: 1,
  calibrations: [],
  activeCalibrationId: null,
  measurements: [],
  nextCalibrationNumber: 1,
  nextMeasurementNumber: {
    line: 1,
    polyline: 1,
    polygon: 1,
    rectangle: 1,
    ellipse: 1,
    cloud: 1,
    count: 1,
  },
};

function ToolController({
  tool,
  selectedId,
  onReady,
}: {
  tool: Tool;
  selectedId: string | null;
  onReady?: (controls: { chooseTool: (next: Tool) => void }) => void;
}) {
  const { activeTool, selectedMeasurementId, chooseTool, selectMeasurement, clearSelection } =
    useWorkspaceState();
  useLayoutEffect(() => {
    if (activeTool !== tool) chooseTool(tool);
  }, [activeTool, tool, chooseTool]);
  useLayoutEffect(() => {
    if (selectedMeasurementId !== selectedId) {
      if (selectedId === null) clearSelection();
      else selectMeasurement(selectedId);
    }
  }, [selectedMeasurementId, selectedId, selectMeasurement, clearSelection]);
  useLayoutEffect(() => {
    onReady?.({ chooseTool });
  }, [onReady, chooseTool]);
  return null;
}

function mount(
  options: {
    tool?: Tool;
    page?: PageState;
    selectedId?: string | null;
    onReady?: (controls: { chooseTool: (next: Tool) => void }) => void;
  } = {},
) {
  const { tool = "count", page = pageState, selectedId = null, onReady } = options;
  act(() => {
    root.render(
      <ThemeProvider>
        <WorkspaceProvider>
          <ToolController tool={tool} selectedId={selectedId} onReady={onReady} />
          <SymbolCountBar />
          <div
            ref={(node) => {
              if (node) host = node;
            }}
          >
            <SymbolCountOverlay
              data={pageData}
              page={page}
              transform={{ panX: 0, panY: 0, zoom: 1 }}
              viewport={{ width: 200, height: 200 }}
              completePath={completePath}
            />
          </div>
        </WorkspaceProvider>
      </ThemeProvider>,
    );
  });
  act(() => startSymbolCount());
}

function statusText(): string | null {
  return container.querySelector('[role="status"]')?.textContent ?? null;
}

function overlayPhase(): string | null {
  return (
    container
      .querySelector<HTMLElement>("[data-symbol-count-phase]")
      ?.getAttribute("data-symbol-count-phase") ?? null
  );
}

function pointerEvent(type: string, x: number, y: number): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "isPrimary", { value: true });
  return event;
}

async function dragBox(x1: number, y1: number, x2: number, y2: number) {
  await act(async () => {
    host.dispatchEvent(pointerEvent("pointerdown", x1, y1));
    window.dispatchEvent(pointerEvent("pointermove", x2, y2));
    window.dispatchEvent(pointerEvent("pointerup", x2, y2));
    await Promise.resolve();
  });
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  stubMatchMedia();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  callbacks = null;
  workerSearch.mockReset();
  workerTerminate.mockReset();
  completePath.mockClear();
  mocks.updateMeasurement.mockReset();
  mocks.renderPageGray.mockReset();
  mocks.createSymbolSearch.mockReset();
  mocks.createSymbolSearch.mockImplementation((_image, given: SymbolSearchCallbacks) => {
    callbacks = given;
    return { search: workerSearch, terminate: workerTerminate };
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  stopSymbolCount();
  symbolCountSession.reset();
});

describe("SymbolCountOverlay error recovery", () => {
  it("does not search the previous page while the current one is still rendering", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });
    mount({ page: { ...pageState, pageNumber: 2 } });
    await dragBox(20, 20, 60, 60);
    expect(mocks.renderPageGray).not.toHaveBeenCalled();
    expect(overlayPhase()).toBe("pick");
  });

  it("keeps the error message after a page render failure and accepts a new box to retry", async () => {
    mocks.renderPageGray
      .mockRejectedValueOnce(new Error("render failed"))
      .mockResolvedValueOnce({ data: new Uint8Array(40_000), width: 200, height: 200 });

    mount();
    expect(overlayPhase()).toBe("pick");

    await dragBox(20, 20, 60, 60);
    expect(overlayPhase()).toBe("error");
    expect(statusText()).toBe(SYMBOL_COUNT_PAGE_PROBLEM);
    expect(getSymbolCount().active).toBe(true);

    // A short click without dragging keeps the error message visible.
    await dragBox(25, 25, 26, 26);
    expect(overlayPhase()).toBe("error");
    expect(statusText()).toBe(SYMBOL_COUNT_PAGE_PROBLEM);
    expect(mocks.renderPageGray).toHaveBeenCalledTimes(1);

    // Dragging a new box retries without leaving Find similar mode.
    await dragBox(30, 30, 70, 70);
    expect(mocks.renderPageGray).toHaveBeenCalledTimes(2);
    expect(overlayPhase()).toBe("scanning");
    expect(statusText()).toBe("Searching the page… 0%");

    act(() => {
      callbacks!.onResult({ matches: [{ x: 50, y: 50, width: 20, height: 20, score: 0.95 }] });
    });
    expect(overlayPhase()).toBe("review");
    expect(statusText()).toBe("1 match");

    const add = Array.from(container.querySelectorAll("button")).find((candidate) =>
      candidate.textContent?.startsWith("Add 1 item"),
    )!;
    act(() => add.click());
    expect(completePath).toHaveBeenCalledWith("count", [{ x: 50, y: 50 }]);
    expect(getSymbolCount().active).toBe(false);
  });

  it("accepts a new box after the worker fails", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });

    mount();
    await dragBox(10, 10, 50, 50);
    act(() => callbacks!.onError("The search could not finish."));
    expect(overlayPhase()).toBe("error");
    expect(statusText()).toBe("The search could not finish.");

    await dragBox(40, 40, 80, 80);
    expect(mocks.renderPageGray).toHaveBeenCalledTimes(2);
    expect(workerSearch).toHaveBeenCalledTimes(2);
    expect(overlayPhase()).toBe("scanning");
    expect(statusText()).toBe("Searching the page… 0%");

    act(() => {
      callbacks!.onResult({ matches: [{ x: 60, y: 60, width: 20, height: 20, score: 0.9 }] });
    });
    expect(overlayPhase()).toBe("review");
    expect(statusText()).toBe("1 match");
  });

  it("recovers when an orientation re-search fails and keeps Escape working in error phase", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });

    mount();
    await dragBox(10, 10, 50, 50);
    act(() => {
      callbacks!.onResult({ matches: [{ x: 30, y: 30, width: 20, height: 20, score: 0.95 }] });
    });
    expect(overlayPhase()).toBe("review");

    const orientation = container.querySelector<HTMLInputElement>(
      '[aria-label="Any orientation"]',
    )!;
    act(() => orientation.click());
    act(() => callbacks!.onError("The search could not finish."));
    expect(overlayPhase()).toBe("error");
    expect(statusText()).toBe("The search could not finish.");

    // Escape mid-drag cancels the box drag without leaving Find similar mode.
    act(() => {
      host.dispatchEvent(pointerEvent("pointerdown", 20, 20));
      window.dispatchEvent(pointerEvent("pointermove", 60, 60));
    });
    expect(container.querySelector("[data-symbol-count-phase] div")).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector("[data-symbol-count-phase] div")).toBeNull();
    expect(getSymbolCount().active).toBe(true);
    expect(statusText()).toBe("The search could not finish.");

    // Dragging a new box retries cleanly.
    await dragBox(20, 20, 60, 60);
    expect(mocks.renderPageGray).toHaveBeenCalledTimes(2);
    expect(overlayPhase()).toBe("scanning");

    // Escape when not dragging leaves Find similar mode.
    act(() => callbacks!.onError("The search could not finish."));
    expect(overlayPhase()).toBe("error");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(getSymbolCount().active).toBe(false);
  });

  it("leaves Escape to a text field and to IME composition", () => {
    mount();
    const field = document.createElement("input");
    document.body.append(field);
    const received = vi.fn();
    field.addEventListener("keydown", received);
    const press = (target: EventTarget, init: KeyboardEventInit = {}) =>
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, ...init }),
        );
      });

    press(field);
    expect(received).toHaveBeenCalledOnce();
    press(window, { isComposing: true });
    expect(getSymbolCount().active).toBe(true);

    field.type = "checkbox";
    press(field);
    expect(getSymbolCount().active).toBe(false);
    field.remove();
  });

  it("clips a box dragged partly off the page to the page bounds before searching", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(160_000),
      width: 400,
      height: 400,
    });

    mount();
    await dragBox(180, 180, 250, 250);
    expect(mocks.renderPageGray).toHaveBeenCalledTimes(1);
    expect(overlayPhase()).toBe("scanning");
    expect(workerSearch.mock.calls[0]?.[0]).toEqual({ x: 360, y: 360, width: 40, height: 40 });
  });

  it("goes back to picking with the small-box message when the box clips to zero area", async () => {
    mount();
    await dragBox(210, 210, 250, 250);
    expect(overlayPhase()).toBe("pick");
    expect(mocks.renderPageGray).not.toHaveBeenCalled();
    expect(statusText()).toBe("The box is too small.");
  });

  it("keeps reviewed matches when completePath rejects by returning false", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });
    completePath.mockReturnValueOnce(false);

    mount();
    await dragBox(20, 20, 60, 60);
    act(() => {
      callbacks!.onResult({
        matches: [
          { x: 50, y: 50, width: 20, height: 20, score: 0.95 },
          { x: 90, y: 50, width: 20, height: 20, score: 0.95 },
        ],
      });
    });

    const add = Array.from(container.querySelectorAll("button")).find((candidate) =>
      candidate.textContent?.startsWith("Add 2 items"),
    )!;
    act(() => add.click());

    expect(completePath).toHaveBeenCalledOnce();
    expect(getSymbolCount().active).toBe(true);
    expect(overlayPhase()).toBe("review");
    expect(symbolCountSession.getState().matches).toHaveLength(2);
  });
});

describe("SymbolCountOverlay bounds, lifecycle, and review", () => {
  it("clips a box dragged off the left and top edges to the page origin", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });

    mount();
    await dragBox(-30, -20, 40, 50);
    expect(mocks.renderPageGray).toHaveBeenCalledTimes(1);
    expect(overlayPhase()).toBe("scanning");
    expect(workerSearch.mock.calls[0]?.[0]).toEqual({ x: 0, y: 0, width: 40, height: 50 });
  });

  it("aborts pending page render on Escape or unmount without calling startSearch", async () => {
    function GatedSymbolCountOverlay() {
      const { active } = useSymbolCount();
      return active ? (
        <SymbolCountOverlay
          data={pageData}
          page={pageState}
          transform={{ panX: 0, panY: 0, zoom: 1 }}
          viewport={{ width: 200, height: 200 }}
          completePath={completePath}
        />
      ) : null;
    }

    function mountGated() {
      act(() => {
        root.render(
          <ThemeProvider>
            <WorkspaceProvider>
              <ToolController tool="count" selectedId={null} />
              <SymbolCountBar />
              <div
                ref={(node) => {
                  if (node) host = node;
                }}
              >
                <GatedSymbolCountOverlay />
              </div>
            </WorkspaceProvider>
          </ThemeProvider>,
        );
      });
      act(() => startSymbolCount());
    }

    let capturedSignal!: AbortSignal;
    let resolveRender!: (image: { data: Uint8Array; width: number; height: number }) => void;
    mocks.renderPageGray.mockImplementation((_page, _bounds, _scale, signal: AbortSignal) => {
      capturedSignal = signal;
      return new Promise((resolve) => {
        resolveRender = resolve;
      });
    });

    mountGated();
    await dragBox(20, 20, 60, 60);
    expect(capturedSignal.aborted).toBe(false);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(capturedSignal.aborted).toBe(true);
    expect(getSymbolCount().active).toBe(false);

    await act(async () => {
      resolveRender({ data: new Uint8Array(40_000), width: 200, height: 200 });
      await Promise.resolve();
    });
    expect(mocks.createSymbolSearch).not.toHaveBeenCalled();

    // Unmounting mid-render also aborts the pending render and resets session state.
    mocks.renderPageGray.mockImplementation((_page, _bounds, _scale, signal: AbortSignal) => {
      capturedSignal = signal;
      return new Promise((resolve) => {
        resolveRender = resolve;
      });
    });
    mountGated();
    await dragBox(20, 20, 60, 60);
    act(() => root.unmount());
    expect(capturedSignal.aborted).toBe(true);
    expect(symbolCountSession.getState()).toMatchObject({ phase: "pick", matches: [] });
    root = createRoot(container);
  });

  it("stops symbol count when tool or page changes and resets on unmount", async () => {
    let controls!: { chooseTool: (next: Tool) => void };
    mount({
      onReady: (c) => {
        controls = c;
      },
    });
    expect(getSymbolCount().active).toBe(true);

    act(() => controls.chooseTool("line"));
    expect(getSymbolCount().active).toBe(false);

    mount({ page: pageState });
    expect(getSymbolCount().active).toBe(true);
    act(() => {
      root.render(
        <ThemeProvider>
          <WorkspaceProvider>
            <ToolController tool="count" selectedId={null} />
            <SymbolCountBar />
            <div
              ref={(node) => {
                if (node) host = node;
              }}
            >
              <SymbolCountOverlay
                data={pageData}
                page={{ ...pageState, pageNumber: 2 }}
                transform={{ panX: 0, panY: 0, zoom: 1 }}
                viewport={{ width: 200, height: 200 }}
                completePath={completePath}
              />
            </div>
          </WorkspaceProvider>
        </ThemeProvider>,
      );
    });
    expect(getSymbolCount().active).toBe(false);
  });

  it("toggles review match on click, ignores outside clicks, and cancels pick-phase drag on Escape", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });
    mount();

    // Escape during active drag in pick phase cancels only the drag.
    act(() => {
      host.dispatchEvent(pointerEvent("pointerdown", 20, 20));
      window.dispatchEvent(pointerEvent("pointermove", 60, 60));
    });
    expect(container.querySelector("[data-symbol-count-phase] div")).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector("[data-symbol-count-phase] div")).toBeNull();
    expect(getSymbolCount().active).toBe(true);

    await dragBox(20, 20, 60, 60);
    act(() => {
      callbacks!.onResult({
        matches: [{ x: 50, y: 50, width: 20, height: 20, score: 0.95 }],
      });
    });

    const matchClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 50,
      clientY: 50,
    });
    const matchStopSpy = vi.spyOn(matchClick, "stopPropagation");
    act(() => host.dispatchEvent(matchClick));
    expect(matchClick.defaultPrevented).toBe(true);
    expect(matchStopSpy).toHaveBeenCalledOnce();
    expect(symbolCountSession.getState().excluded.has(0)).toBe(true);

    const outsideClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 190,
      clientY: 190,
    });
    const outsideStopSpy = vi.spyOn(outsideClick, "stopPropagation");
    act(() => host.dispatchEvent(outsideClick));
    expect(outsideClick.defaultPrevented).toBe(false);
    expect(outsideStopSpy).not.toHaveBeenCalled();
    expect(symbolCountSession.getState().excluded.has(0)).toBe(true);
  });

  it("appends accepted points to a selected visible count measurement or creates a new count", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });
    const pageWithCount: PageState = {
      ...pageState,
      measurements: [
        {
          id: "count-1",
          name: "Doors",
          type: "count",
          calibrationId: null,
          classificationValueIds: [],
          visible: true,
          points: [{ x: 10, y: 10 }],
        },
        {
          id: "count-hidden",
          name: "Hidden Doors",
          type: "count",
          calibrationId: null,
          classificationValueIds: [],
          visible: false,
          points: [{ x: 15, y: 15 }],
        },
      ],
    };

    mount({ page: pageWithCount, selectedId: "count-1" });
    await dragBox(20, 20, 60, 60);
    act(() => {
      callbacks!.onResult({
        matches: [{ x: 120, y: 80, width: 20, height: 20, score: 0.95 }],
      });
    });
    const addSelected = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.startsWith("Add 1 item"),
    )!;
    act(() => addSelected.click());

    expect(mocks.updateMeasurement).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "count-1",
      points: [
        { x: 10, y: 10 },
        { x: 120, y: 80 },
      ],
    });
    expect(completePath).not.toHaveBeenCalled();

    // Selecting a hidden count creates a new count instead of updating the hidden one.
    mocks.updateMeasurement.mockClear();
    mount({ page: pageWithCount, selectedId: "count-hidden" });
    await dragBox(20, 20, 60, 60);
    act(() => {
      callbacks!.onResult({
        matches: [{ x: 140, y: 90, width: 20, height: 20, score: 0.95 }],
      });
    });
    const addNew = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.startsWith("Add 1 item"),
    )!;
    act(() => addNew.click());

    expect(completePath).toHaveBeenCalledWith("count", [{ x: 140, y: 90 }]);
    expect(mocks.updateMeasurement).not.toHaveBeenCalled();
  });
});

describe("SymbolCountOverlay duplicates", () => {
  it("skips the symbols of the count the items are added to when Add is pressed", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(40_000),
      width: 200,
      height: 200,
    });
    mocks.updateMeasurement.mockReturnValue(false);
    const pageWith = (points: { x: number; y: number }[]): PageState => ({
      ...pageState,
      measurements: [
        { id: "a", type: "count", visible: true, points } as PageState["measurements"][number],
      ],
    });
    const counted = pageWith([{ x: 30, y: 30 }]);
    const addButton = () =>
      Array.from(container.querySelectorAll("button")).find((candidate) =>
        candidate.textContent?.startsWith("Add "),
      )!;

    mount({ page: counted });
    await dragBox(20, 20, 40, 40);
    act(() => {
      callbacks!.onResult({
        matches: [
          { x: 60, y: 60, width: 20, height: 20, score: 0.95 },
          { x: 120, y: 120, width: 20, height: 20, score: 0.9 },
        ],
      });
    });
    expect(addButton().textContent).toBe("Add 2 items");

    // Selecting a count that already holds one of the symbols.
    mount({ page: counted, selectedId: "a" });
    expect(addButton().textContent).toBe("Add 1 item");
    act(() => addButton().click());
    expect(mocks.updateMeasurement).toHaveBeenLastCalledWith({
      pageNumber: 1,
      id: "a",
      points: [
        { x: 30, y: 30 },
        { x: 60, y: 60 },
      ],
    });

    // Undoing that item makes its symbol available again, without a new search.
    mount({ page: pageWith([]), selectedId: "a" });
    expect(addButton().textContent).toBe("Add 2 items");
    expect(workerSearch).toHaveBeenCalledTimes(1);
  });
});

describe("SymbolCountOverlay candidates and input guards", () => {
  const image = { data: new Uint8Array(40_000), width: 200, height: 200 };

  function match(x: number, score: number) {
    return { x, y: 50, width: 20, height: 20, score };
  }

  async function review(matches: ReturnType<typeof match>[]) {
    await dragBox(20, 20, 60, 60);
    act(() => callbacks!.onResult({ matches }));
  }

  function similarity(label: string) {
    chooseSelectOption(
      container.querySelector<HTMLButtonElement>('button[aria-label="Similarity"]')!,
      label,
    );
  }

  function click(x: number) {
    act(() => {
      host.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: 50 }),
      );
    });
  }

  function barButton(start: string) {
    return [...container.querySelectorAll("button")].find((item) =>
      item.textContent?.startsWith(start),
    )!;
  }

  function pressEscape(target: EventTarget = window) {
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
  }

  beforeEach(() => {
    mocks.renderPageGray.mockResolvedValue(image);
  });

  it("adds only matches over the chosen similarity that the user left in", async () => {
    mount();
    await review([match(30, 0.95), match(70, 0.85), match(110, 0.75), match(150, 0.65)]);

    similarity("Balanced");
    expect(statusText()).toBe("3 matches");
    similarity("Exact");
    expect(statusText()).toBe("1 match");
    // A match below the threshold cannot be toggled.
    click(70);
    similarity("High");
    expect(statusText()).toBe("2 matches");

    click(30);
    expect(statusText()).toBe("1 match");
    click(30);
    expect(statusText()).toBe("2 matches");
    click(70);

    act(() => barButton("Add 1 item").click());
    expect(completePath).toHaveBeenCalledExactlyOnceWith("count", [{ x: 30, y: 50 }]);
  });

  it("disables Add when every match is taken out", async () => {
    mount();
    await review([match(30, 0.95)]);
    click(30);
    expect(barButton("Add 0 items").disabled).toBe(true);
  });

  it("adds nothing when the search is cancelled from the bar", async () => {
    mount();
    await review([match(30, 0.95)]);
    act(() => barButton("Cancel").click());
    expect(getSymbolCount().active).toBe(false);
    expect(completePath).not.toHaveBeenCalled();
    expect(mocks.updateMeasurement).not.toHaveBeenCalled();
  });

  it("fills accepted matches and only outlines the ones taken out", async () => {
    const drawn: string[] = [];
    let current = "";
    const context = {
      setTransform: vi.fn(),
      clearRect: () => (drawn.length = 0),
      setLineDash: vi.fn(),
      beginPath: vi.fn(),
      rect: (...box: number[]) => (current = box.join(",")),
      fill: () => drawn.push(`fill ${current}`),
      stroke: () => drawn.push(`stroke ${current}`),
    };
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );

    mount();
    // The third match is below the default threshold and the second is narrower than a marker.
    await review([match(30, 0.95), { ...match(70, 0.95), width: 4, height: 4 }, match(150, 0.1)]);
    click(30);

    expect(drawn).toEqual(["stroke 20,40,20,20", "fill 64,44,12,12", "stroke 64,44,12,12"]);
  });

  it("leaves Escape to an open menu or modal dialog", () => {
    mount();
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    container.append(menu);
    pressEscape(menu);
    expect(getSymbolCount().active).toBe(true);
    menu.remove();

    const dialog = document.createElement("dialog");
    dialog.open = true;
    document.body.append(dialog);
    pressEscape();
    expect(getSymbolCount().active).toBe(true);
    dialog.remove();

    pressEscape();
    expect(getSymbolCount().active).toBe(false);
  });

  it("does not start a box from another button, the keyboard controls or a cancelled drag", async () => {
    mount();
    const controls = document.createElement("div");
    controls.setAttribute("data-keyboard-controls", "");
    host.append(controls);
    const release = () => window.dispatchEvent(pointerEvent("pointerup", 90, 90));

    await act(async () => {
      const secondary = new PointerEvent("pointerdown", { bubbles: true, button: 2 });
      Object.defineProperty(secondary, "isPrimary", { value: true });
      host.dispatchEvent(secondary);
      release();
      controls.dispatchEvent(pointerEvent("pointerdown", 20, 20));
      release();
      host.dispatchEvent(pointerEvent("pointerdown", 20, 20));
      window.dispatchEvent(pointerEvent("pointercancel", 60, 60));
      release();
      await Promise.resolve();
    });

    expect(mocks.renderPageGray).not.toHaveBeenCalled();
    expect(overlayPhase()).toBe("pick");
    controls.remove();
  });
});
