/* @vitest-environment jsdom */

import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptySession, SessionProvider, useSessionState } from "../../app/sessionState";
import { AppProvider } from "../../app/state";
import { WorkspaceProvider } from "../../app/workspaceState";
import { rect } from "../../test/domTestUtils";
import { useShortcutHandlers } from "../../utils/shortcuts/dispatcher";
import { resetMarkupState, setMarkupState } from "../markups/markupStore";
import { getSelectedCountItem, setSelectedCountItem } from "../measurements/countItemFocus";
import type { Measurement } from "../../types/domain";
import {
  buildViewerContextMenuItems,
  ViewerContextMenu,
  ViewerContextMenuLayer,
  type ViewerContextMenuModel,
} from "./ViewerContextMenu";
import { openViewerContextMenu } from "./viewerContextMenuStore";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const polygonMeasurement: Measurement = {
  id: "poly-1",
  name: "Parcel",
  type: "polygon",
  calibrationId: "cal-1",
  points: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ],
  classificationValueIds: [],
  visible: true,
};

const lineMeasurement: Measurement = {
  id: "line-1",
  name: "Edge",
  type: "line",
  calibrationId: "cal-1",
  points: [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
  ],
  classificationValueIds: [],
  visible: true,
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

function renderHost(
  overrides: Partial<ViewerContextMenuModel & { onClose: (restoreFocus?: boolean) => void }> = {},
) {
  const onClose = overrides.onClose ?? vi.fn();
  const model: ViewerContextMenuModel = {
    request: { kind: "measurement", clientX: 120, clientY: 160, measurementId: "poly-1" },
    selectedMeasurements: [polygonMeasurement],
    pageMeasurementIds: ["poly-1", "line-1"],
    showLabels: true,
    canPaste: true,
    duplicateDisabled: false,
    copyDisabled: false,
    canSubtractArea: true,
    onOpenDetails: vi.fn(),
    onDuplicate: vi.fn(),
    onCopy: vi.fn(),
    onPaste: vi.fn(),
    onToggleVisibility: vi.fn(),
    onSubtractArea: vi.fn(),
    onDelete: vi.fn(),
    onToggleLabels: vi.fn(),
    onSelectAll: vi.fn(),
    ...overrides,
  };
  const items = buildViewerContextMenuItems(model);
  act(() => {
    root!.render(
      <ViewerContextMenu
        x={model.request.clientX}
        y={model.request.clientY}
        items={items}
        onClose={onClose}
      />,
    );
  });
  return { ...model, onClose };
}

function menuItems(): HTMLButtonElement[] {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
}

const labels = () => menuItems().map((item) => item.firstElementChild!.textContent);

describe("ViewerContextMenu", () => {
  it("shows the keys that do the same", () => {
    renderHost();
    const keys = Object.fromEntries(
      menuItems().map((item) => [item.children[0]!.textContent, item.children[1]?.textContent]),
    );
    expect(keys).toMatchObject({ Duplicate: "Ctrl+D", "Subtract area": "S", Delete: "Delete" });
  });

  it("returns to the entire count and labels actions that affect all items", () => {
    setSelectedCountItem({ measurementId: "c1", index: 0 });
    const props = renderHost({
      request: { kind: "measurement", clientX: 120, clientY: 160, measurementId: "c1" },
      selectedMeasurements: [{ ...lineMeasurement, type: "count", id: "c1", calibrationId: null }],
    });
    expect(labels()).toEqual([
      "Select entire count",
      "Count details",
      "Duplicate count",
      "Copy count",
      "Hide count",
      "Delete count",
    ]);
    act(() => menuItems()[0]!.click());
    expect(getSelectedCountItem()).toBeNull();
    expect(props.onClose).toHaveBeenCalledWith(true);
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it("shows single area measurement actions including Subtract area and runs callbacks", () => {
    const props = renderHost();
    expect(labels()).toEqual(["Details", "Duplicate", "Copy", "Hide", "Subtract area", "Delete"]);

    act(() => menuItems()[4]!.click());
    expect(props.onSubtractArea).toHaveBeenCalledOnce();
    expect(props.onClose).toHaveBeenCalledWith(false);
  });

  it("omits Subtract area for non-area measurements and omits single-only actions for multi-selection", () => {
    renderHost({
      request: { kind: "measurement", clientX: 120, clientY: 160, measurementId: "line-1" },
      selectedMeasurements: [lineMeasurement],
    });
    expect(labels()).toEqual(["Details", "Duplicate", "Copy", "Hide", "Delete"]);

    renderHost({
      selectedMeasurements: [polygonMeasurement, lineMeasurement],
    });
    expect(labels()).toEqual(["Duplicate", "Copy", "Hide", "Delete"]);
  });

  it("shows empty-canvas actions and draft actions with disabled states", () => {
    const onFitPage = vi.fn();
    const onActualSize = vi.fn();
    const canvasProps = renderHost({
      request: { kind: "canvas", clientX: 80, clientY: 90, onFitPage, onActualSize },
      canPaste: false,
      showLabels: false,
    });
    const canvasButtons = menuItems();
    expect(labels()).toEqual(["Paste", "Fit page", "Actual size", "Show labels", "Select all"]);
    expect(canvasButtons[0]!.disabled).toBe(true);
    act(() => canvasButtons[1]!.click());
    expect(onFitPage).toHaveBeenCalledOnce();
    act(() => canvasButtons[4]!.click());
    expect(canvasProps.onSelectAll).toHaveBeenCalledOnce();

    const onFinish = vi.fn();
    const onUndoPoint = vi.fn();
    const onCancel = vi.fn();
    renderHost({
      request: {
        kind: "draft",
        clientX: 100,
        clientY: 100,
        showFinish: true,
        canFinish: false,
        canUndoPoint: true,
        onFinish,
        onUndoPoint,
        onCancel,
      },
    });
    const draftButtons = menuItems();
    expect(labels()).toEqual(["Finish", "Undo last point", "Cancel"]);
    expect(draftButtons[0]!.disabled).toBe(true);
    expect(draftButtons[1]!.disabled).toBe(false);
    act(() => draftButtons[1]!.click());
    expect(onUndoPoint).toHaveBeenCalledOnce();
  });

  it("supports keyboard navigation skipping disabled items, Escape dismissal, and outside dismissal", () => {
    const props = renderHost({
      request: {
        kind: "canvas",
        clientX: 80,
        clientY: 90,
        onFitPage: vi.fn(),
        onActualSize: vi.fn(),
      },
      canPaste: false,
    });
    const items = menuItems();
    const menu = document.body.querySelector<HTMLDivElement>('[role="menu"]')!;
    expect(document.activeElement).toBe(menu);

    // ArrowDown skips disabled Paste and lands on Fit page
    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[1]);

    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[2]);

    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[4]);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(props.onClose).toHaveBeenCalledWith(true);

    act(() => {
      window.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(props.onClose).toHaveBeenCalledWith(false);
  });
});

function SessionLoader() {
  const { session, loadSession } = useSessionState();
  useLayoutEffect(() => {
    if (!session)
      loadSession(createEmptySession({ name: "plan.pdf", size: 1, lastModified: 1 }, 1));
  }, [session, loadSession]);
  return null;
}

describe("ViewerContextMenu focus, dismissal and placement", () => {
  function renderMenu(disabled: boolean[], position = { x: 40, y: 50 }) {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const items = disabled.map((isDisabled, index) => ({
      id: `item-${index}`,
      label: `Item ${index}`,
      disabled: isDisabled,
      onSelect,
    }));
    act(() => {
      root!.render(<ViewerContextMenu {...position} items={items} onClose={onClose} />);
    });
    const menu = document.body.querySelector<HTMLDivElement>('[role="menu"]')!;
    return { menu, onClose, onSelect };
  }

  function press(key: string) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    act(() => {
      document.activeElement!.dispatchEvent(event);
    });
    return event;
  }

  const focused = () => document.activeElement?.textContent;

  it("wraps arrow navigation over enabled items and jumps with Home and End", () => {
    renderMenu([true, false, true, false, true]);
    press("ArrowUp");
    expect(focused()).toBe("Item 3");
    press("ArrowDown");
    expect(focused()).toBe("Item 1");
    press("ArrowUp");
    expect(focused()).toBe("Item 3");
    press("Home");
    expect(focused()).toBe("Item 1");
    press("End");
    expect(focused()).toBe("Item 3");
  });

  it("keeps focus on the menu and selects nothing when every item is disabled", () => {
    const { menu, onClose, onSelect } = renderMenu([true, true]);
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) press(key);
    expect(document.activeElement).toBe(menu);
    act(() => menuItems()[0]!.click());
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Tab without taking focus back and lets the browser move on", () => {
    const { onClose } = renderMenu([false]);
    expect(press("Tab").defaultPrevented).toBe(false);
    expect(onClose).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("keeps Escape from reaching the viewer shortcuts", () => {
    const shortcut = vi.fn();
    window.addEventListener("keydown", shortcut);
    try {
      const { onClose } = renderMenu([false]);
      expect(press("Escape").defaultPrevented).toBe(true);
      expect(shortcut).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledExactlyOnceWith(true);
    } finally {
      window.removeEventListener("keydown", shortcut);
    }
  });

  it("stays open for a press inside and closes on wheel, resize or window blur", () => {
    const { onClose } = renderMenu([false]);
    act(() => {
      menuItems()[0]!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    for (const type of ["wheel", "resize", "blur"]) {
      onClose.mockClear();
      act(() => {
        window.dispatchEvent(new Event(type));
      });
      expect(onClose, type).toHaveBeenCalledExactlyOnceWith(false);
    }
  });

  it.each([
    { at: "past the bottom right", x: 1000, y: 700, left: "816px", top: "460px" },
    { at: "past the top left", x: -5, y: 2, left: "8px", top: "8px" },
    { at: "with room to spare", x: 100, y: 120, left: "100px", top: "120px" },
  ])("keeps a menu opened $at inside the window", ({ x, y, left, top }) => {
    vi.stubGlobal("innerWidth", 1024);
    vi.stubGlobal("innerHeight", 768);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect(200, 300));
    const { menu } = renderMenu([false], { x, y });
    expect([menu.style.left, menu.style.top]).toEqual([left, top]);
  });

  it("returns focus to the viewer only when the dismissal asks for it", () => {
    const onFocusViewer = vi.fn();
    act(() => {
      root!.render(
        <AppProvider>
          <SessionProvider>
            <WorkspaceProvider>
              <SessionLoader />
              <ViewerContextMenuLayer
                onFocusViewer={onFocusViewer}
                selectedMeasurements={[]}
                viewerPageBounds={null}
                getViewerZoom={() => null}
                markApplicationCopy={vi.fn()}
                measurementEditActive={false}
                duplicateDisabled
                canSubtractArea={false}
                onOpenDetails={vi.fn()}
                onDuplicate={vi.fn()}
                onSubtractArea={vi.fn()}
                onDelete={vi.fn()}
              />
            </WorkspaceProvider>
          </SessionProvider>
        </AppProvider>,
      );
    });
    const open = () =>
      act(() =>
        openViewerContextMenu({
          kind: "canvas",
          clientX: 10,
          clientY: 10,
          onFitPage: vi.fn(),
          onActualSize: vi.fn(),
        }),
      );

    open();
    press("Tab");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(onFocusViewer).not.toHaveBeenCalled();

    open();
    press("Escape");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(onFocusViewer).toHaveBeenCalledOnce();
  });

  it("pastes the copied markups on the empty plan", () => {
    const pasted = vi.fn();
    function Shortcuts() {
      useShortcutHandlers((action) => {
        pasted(action);
        return true;
      });
      return null;
    }
    act(() => {
      root!.render(
        <AppProvider>
          <SessionProvider>
            <WorkspaceProvider>
              <SessionLoader />
              <Shortcuts />
              <ViewerContextMenuLayer
                onFocusViewer={vi.fn()}
                selectedMeasurements={[]}
                viewerPageBounds={null}
                getViewerZoom={() => null}
                markApplicationCopy={vi.fn()}
                measurementEditActive={false}
                duplicateDisabled
                canSubtractArea={false}
                onOpenDetails={vi.fn()}
                onDuplicate={vi.fn()}
                onSubtractArea={vi.fn()}
                onDelete={vi.fn()}
              />
            </WorkspaceProvider>
          </SessionProvider>
        </AppProvider>,
      );
    });
    const open = () =>
      act(() =>
        openViewerContextMenu({
          kind: "canvas",
          clientX: 10,
          clientY: 10,
          onFitPage: vi.fn(),
          onActualSize: vi.fn(),
        }),
      );
    open();
    expect(menuItems()[0]!.disabled).toBe(true);
    act(() => setMarkupState({ clipboard: { pageNumber: 1, markups: [] } }));
    // As with another tool: nothing would take the shortcut.
    expect(menuItems()[0]!.disabled).toBe(true);
    act(() => setMarkupState({ enabled: true }));
    expect(menuItems()[0]!.disabled).toBe(false);
    act(() => menuItems()[0]!.click());
    expect(pasted).toHaveBeenCalledExactlyOnceWith("edit.paste");
    act(() => resetMarkupState());
  });
});
