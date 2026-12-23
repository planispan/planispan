// @vitest-environment jsdom

import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useAppState } from "../../app/state";
import { createEmptySession, SessionProvider, useSessionState } from "../../app/sessionState";
import { ThemeProvider } from "../../app/themeState";
import { useWorkspaceState, WorkspaceProvider } from "../../app/workspaceState";
import type { Markup, Measurement } from "../../types/domain";
import { MarkupBar } from "./MarkupBar";
import { MarkupOverlay, type MeasurementUnderPoint } from "./MarkupOverlay";
import { closeViewerContextMenu, getViewerContextMenu } from "../viewer/viewerContextMenuStore";
import { runShortcutAction } from "../../utils/shortcuts/dispatcher";
import type { ActionId } from "../../utils/shortcuts/bindings";
import { getMarkupState, resetMarkupState, selectMarkups, setMarkupState } from "./markupStore";

let root: Root;
let container: HTMLDivElement;
let session: ReturnType<typeof useSessionState>;
let workspace: ReturnType<typeof useWorkspaceState>;
let appErrors: ReturnType<typeof useAppState>["state"]["errorNotifications"];
let reachedCanvas: string[];
let underPointer: MeasurementUnderPoint | null;

/** Twice the page size on screen, so page and screen points cannot be mixed up. */
const initialTransform = { zoom: 2, panX: 10, panY: 20 };
let transform = initialTransform;
let redraw: () => void;

function Harness() {
  const [, setDraws] = useState(0);
  const sessionValue = useSessionState();
  const workspaceValue = useWorkspaceState();
  const { errorNotifications } = useAppState().state;
  useLayoutEffect(() => {
    session = sessionValue;
    workspace = workspaceValue;
    appErrors = errorNotifications;
    redraw = () => setDraws((count) => count + 1);
  });
  const page = sessionValue.session?.pages[1];
  return (
    <>
      <MarkupBar />
      <div data-testid="host" tabIndex={0}>
        <div data-testid="canvas" onPointerDown={() => reachedCanvas.push("pointerdown")} />
        {page && (
          <MarkupOverlay
            pageNumber={1}
            page={page}
            bounds={{ width: 500, height: 400, rotation: 0 }}
            transform={transform}
            viewport={{ width: 1000, height: 800 }}
            interactive
            measurementAt={() => underPointer}
          />
        )}
      </div>
    </>
  );
}

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  resetMarkupState();
  reachedCanvas = [];
  underPointer = null;
  closeViewerContextMenu();
  transform = initialTransform;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <AppProvider>
        <ThemeProvider>
          <SessionProvider>
            <WorkspaceProvider>
              <Harness />
            </WorkspaceProvider>
          </SessionProvider>
        </ThemeProvider>
      </AppProvider>,
    ),
  );
  await act(async () => {
    session.loadSession(createEmptySession({ name: "a.pdf", size: 1, lastModified: 1 }, 1));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const markups = () => session.session!.pages[1]!.markups ?? [];
const canvas = () => container.querySelector<HTMLElement>("[data-testid=canvas]")!;
const editor = () => container.querySelector<HTMLTextAreaElement>("textarea");
const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

/** Dispatches a pointer event at a page point. */
async function pointer(type: string, x: number, y: number, init: PointerEventInit = {}) {
  await act(async () => {
    const target = type === "pointerdown" ? canvas() : window;
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        pointerId: 1,
        clientX: x * transform.zoom + transform.panX,
        clientY: y * transform.zoom + transform.panY,
        ...init,
      }),
    );
  });
}
async function press(x: number, y: number) {
  await pointer("pointerdown", x, y);
  await pointer("pointerup", x, y);
}
async function drag(from: [number, number], to: [number, number], init?: PointerEventInit) {
  await pointer("pointerdown", ...from, init);
  await pointer("pointermove", ...to, init);
  await pointer("pointerup", ...to, init);
}
async function key(name: string, type = "keydown", init: KeyboardEventInit = {}) {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true, ...init }),
    );
  });
}
async function write(text: string) {
  await act(async () => {
    const field = editor()!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function draw(kind: Markup["type"]) {
  await act(async () => {
    workspace.chooseTool("markup");
    setMarkupState({ kind });
  });
}
async function add(...items: Markup[]) {
  await act(async () => {
    session.setMarkups({ pageNumber: 1, markups: items });
  });
}
const arrow: Markup = {
  id: "arrow",
  type: "arrow",
  points: [
    { x: 100, y: 100 },
    { x: 200, y: 100 },
  ],
  color: "#d92d20",
  size: 10,
};
const highlight: Markup = {
  id: "highlight",
  type: "highlight",
  points: [
    { x: 100, y: 100 },
    { x: 200, y: 200 },
  ],
  color: "#e6b800",
  size: 10,
};

describe("drawing markups", () => {
  it("writes a text where the user clicks, at a size that reads the same at any zoom", async () => {
    await draw("text");
    await press(50, 60);
    expect(document.activeElement).toBe(editor());
    expect(markups()).toEqual([]);
    await write("Check\nthis  ");
    await key("Escape");
    expect(markups()).toMatchObject([
      // The middle of the first line is where the click was.
      { type: "text", points: [{ x: 50, y: 55 }], size: 8, text: "Check\nthis" },
    ]);
    expect(getMarkupState().selectedIds).toEqual([markups()[0]!.id]);
    expect(reachedCanvas).toEqual([]);
  });

  it("only confirms the text with the press that leaves it", async () => {
    await draw("text");
    await press(50, 60);
    await write("Note");
    // The viewer takes the focus before the press reaches the overlay.
    window.addEventListener("pointerdown", () => editor()?.blur(), { once: true, capture: true });
    await press(300, 300);
    expect(markups()).toHaveLength(1);
    expect(editor()).toBeNull();
    expect(getMarkupState().selectedIds).toEqual([markups()[0]!.id]);
  });

  it("keeps the text open in another window and saves it before the page closes", async () => {
    await draw("text");
    await press(50, 60);
    // Leaving the window blurs the field but keeps it as the active element.
    await act(async () => editor()!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(editor()).not.toBeNull();
    await write("Half written");
    await act(async () => window.dispatchEvent(new Event("beforeunload")));
    expect(markups()).toMatchObject([{ text: "Half written" }]);
  });

  it("stays in the tool while the plan hides its measurements, so the new markup is seen", async () => {
    await act(async () => session.updateSettings({ showMeasurements: false }));
    await draw("stamp");
    await press(40, 50);
    expect(workspace.activeTool).toBe("markup");
  });

  it("leaves nothing behind when no text was written", async () => {
    await draw("text");
    await press(50, 60);
    await key("Escape");
    expect(markups()).toEqual([]);
    expect(session.canUndo).toBe(false);
  });

  it("draws an arrow by dragging or with two clicks, straight with Shift", async () => {
    await draw("arrow");
    await drag([20, 20], [120, 50], { shiftKey: true });
    expect(workspace.activeTool).toBe("select");
    await draw("arrow");
    await press(300, 300);
    expect(markups()).toHaveLength(1);
    await press(350, 320);
    expect(markups().map((markup) => markup.points)).toEqual([
      [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
      ],
      [
        { x: 300, y: 300 },
        { x: 350, y: 320 },
      ],
    ]);
  });

  it("keeps the second point on the page and drops a draft with Escape", async () => {
    await draw("highlight");
    await drag([20, 20], [900, 900]);
    expect(markups()[0]!.points[1]).toEqual({ x: 500, y: 400 });
    await draw("highlight");
    await press(300, 100);
    await key("Escape");
    await pointer("pointermove", 320, 120);
    expect(markups()).toHaveLength(1);
  });

  it("places a stamp and ignores a click outside the page", async () => {
    await draw("stamp");
    await press(-4, 20);
    expect(markups()).toEqual([]);
    await press(40, 50);
    expect(markups()).toMatchObject([{ type: "stamp", stamp: "approved" }]);
    expect(container.querySelector("[data-markup-id]")!.textContent).toBe("APPROVED");
  });

  it("starts in the middle of the view with Enter", async () => {
    await draw("stamp");
    await key("Enter");
    expect(markups()[0]!.points).toEqual([{ x: 245, y: 190 }]);
  });
});

describe("editing markups", () => {
  it("moves a markup in one step to undo and leaves other presses to the canvas", async () => {
    await add(arrow);
    await press(300, 300);
    expect(reachedCanvas).toEqual(["pointerdown"]);
    await drag([150, 100], [160, 130]);
    expect(reachedCanvas).toHaveLength(1);
    expect(markups()[0]!.points).toEqual([
      { x: 110, y: 130 },
      { x: 210, y: 130 },
    ]);
    await act(async () => session.undo());
    expect(markups()).toEqual([arrow]);
  });

  it("reshapes by a handle of the selected markup", async () => {
    await add(highlight);
    await press(150, 150);
    await drag([100, 100], [80, 90]);
    expect(markups()[0]!.points).toEqual([
      { x: 200, y: 200 },
      { x: 80, y: 90 },
    ]);
  });

  it("nudges with the arrows, saving once, and deletes and duplicates by shortcut", async () => {
    await add(arrow);
    await press(150, 100);
    await key("ArrowRight");
    await key("ArrowRight");
    expect(markups()).toEqual([arrow]);
    await key("ArrowRight", "keyup");
    expect(markups()[0]!.points[0]).toEqual({ x: 102, y: 100 });
    await key("d", "keydown", { ctrlKey: true });
    expect(markups()).toHaveLength(2);
    expect(getMarkupState().selectedIds).toEqual([markups()[1]!.id]);
    await key("Delete");
    expect(markups()).toHaveLength(1);
    expect(getMarkupState().selectedIds).toEqual([]);
  });

  it("reaches every markup with the brackets", async () => {
    await add(arrow, highlight);
    await act(async () => workspace.chooseTool("markup"));
    const order: string[] = [];
    for (const name of ["]", "]", "]", "["]) {
      await key(name);
      order.push(...getMarkupState().selectedIds);
    }
    expect(order).toEqual(["arrow", "highlight", "arrow", "highlight"]);
  });

  it("keeps a move whose release was lost, by leaving the window or by a button already up", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 130);
    await act(async () => window.dispatchEvent(new Event("blur")));
    await pointer("pointermove", 190, 160);
    await pointer("pointerup", 190, 160);
    expect(markups()[0]!.points[0]).toEqual({ x: 110, y: 130 });
    await pointer("pointerdown", 160, 130);
    await pointer("pointermove", 170, 130);
    await pointer("pointermove", 300, 300, { buttons: 0 });
    expect(markups()[0]!.points[0]).toEqual({ x: 120, y: 130 });
  });

  it("saves the place where the release was, even if no move came before it", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointerup", 160, 130);
    expect(markups()[0]!.points[0]).toEqual({ x: 110, y: 130 });
  });

  it("keeps a move when a control stops the release or the viewer changes mode", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 130);
    await act(async () => workspace.chooseTool("hand"));
    expect(markups()[0]!.points[0]).toEqual({ x: 110, y: 130 });
  });

  it("only takes back a move with Escape", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 130);
    await key("Escape");
    await pointer("pointerup", 160, 130);
    expect(markups()).toEqual([arrow]);
    expect(getMarkupState().selectedIds).toEqual(["arrow"]);
  });

  it("keeps a color given while it moves", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 130);
    await add({ ...arrow, color: "#000000" });
    await pointer("pointerup", 160, 130);
    expect(markups()).toMatchObject([{ color: "#000000", points: [{ x: 110, y: 130 }, {}] }]);
  });

  it("follows only the pointer that started the drag", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 110);
    await pointer("pointermove", 300, 300, { pointerId: 2, isPrimary: false });
    await pointer("pointerup", 300, 300, { pointerId: 2, isPrimary: false });
    expect(markups()).toEqual([arrow]);
    await pointer("pointerup", 160, 110);
    expect(markups()[0]!.points[0]).toEqual({ x: 110, y: 110 });
  });

  it("stays under the pointer when the view zooms during a drag", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await act(async () => {
      transform = { zoom: 4, panX: -30, panY: 5 };
      redraw();
    });
    await pointer("pointermove", 160, 130);
    await pointer("pointerup", 160, 130);
    expect(markups()[0]!.points[0]).toEqual({ x: 110, y: 130 });
  });

  it("does not bring back a markup undone or deleted while it moves", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 130);
    await act(async () => session.undo());
    await pointer("pointerup", 160, 130);
    expect(markups()).toEqual([]);
    expect(session.canRedo).toBe(true);
    await act(async () => session.redo());
    await press(150, 100);
    await key("ArrowRight");
    await key("Delete");
    await key("ArrowRight", "keyup");
    expect(markups()).toEqual([]);
  });

  it("saves a nudge when the selection moves on, and says what is selected", async () => {
    const note: Markup = {
      ...arrow,
      id: "note",
      type: "text",
      points: [{ x: 20, y: 20 }],
      text: "Fix\nthis",
    };
    await add(arrow, note);
    await press(150, 100);
    const status = () => container.querySelector("[data-testid=host] [role=status]")!.textContent;
    expect(status()).toBe("Arrow markup 1 of 2 selected.");
    await key("ArrowRight");
    await key("]");
    expect(markups()[0]!.points[0]).toEqual({ x: 101, y: 100 });
    expect(status()).toBe("Text markup 2 of 2 selected: Fix this");
  });

  it("leaves a measurement label inside a highlight to the canvas", async () => {
    await add(highlight);
    underPointer = { area: 0, handle: false };
    await press(150, 150);
    expect(reachedCanvas).toEqual(["pointerdown"]);
    underPointer = null;
    await press(150, 150);
    expect(getMarkupState().selectedIds).toEqual(["highlight"]);
  });

  it("gives way when a measurement is selected", async () => {
    await add(arrow);
    await press(150, 100);
    await act(async () => workspace.selectMeasurement("wall"));
    expect(getMarkupState().selectedIds).toEqual([]);
  });
});

describe("crowded plans", () => {
  const text: Markup = {
    ...arrow,
    id: "text",
    type: "text",
    points: [{ x: 120, y: 120 }],
    text: "Note",
  };
  const callout: Markup = {
    ...arrow,
    id: "callout",
    type: "callout",
    points: [
      { x: 40, y: 300 },
      { x: 200, y: 300 },
    ],
    text: "Here",
  };
  const ids = () => getMarkupState().selectedIds;
  const menu = async (x: number, y: number) => {
    await act(async () => {
      canvas().dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: x * transform.zoom + transform.panX,
          clientY: y * transform.zoom + transform.panY,
        }),
      );
    });
    const request = getViewerContextMenu();
    return request?.kind === "items" ? request.items : [];
  };

  it("moves a text at once with the Markup tool, without starting another", async () => {
    await add(text);
    await draw("text");
    await drag([122, 124], [152, 134]);
    expect(editor()).toBeNull();
    expect(markups()).toMatchObject([{ points: [{ x: 150, y: 130 }] }]);
    // Right beside it, a new one starts.
    await press(150, 160);
    expect(editor()).not.toBeNull();
  });

  it("confirms the text being written and moves another in the same press", async () => {
    await add(text);
    await draw("text");
    await press(300, 60);
    await write("New");
    await drag([122, 124], [132, 124]);
    expect(markups().map((markup) => markup.text)).toEqual(["Note", "New"]);
    expect(markups()[0]!.points).toEqual([{ x: 130, y: 120 }]);
    expect(ids()).toEqual(["text"]);
  });

  it("takes the smaller of a highlight and a measurement", async () => {
    await add(highlight);
    underPointer = { area: 9999, handle: false };
    await press(150, 150);
    expect(ids()).toEqual([]);
    underPointer = { area: 10001, handle: false };
    await press(150, 150);
    expect(ids()).toEqual(["highlight"]);
  });

  it("leaves the handles of a measurement to the canvas", async () => {
    await add(text);
    underPointer = { area: 0, handle: true };
    await press(122, 124);
    expect(ids()).toEqual([]);
    expect(reachedCanvas).toEqual(["pointerdown"]);
  });

  it("goes through what is stacked with Alt", async () => {
    await add(highlight, text);
    underPointer = { area: 1e6, handle: false };
    const altPress = () => drag([122, 124], [122, 124], { altKey: true });
    await altPress();
    expect(ids()).toEqual(["text"]);
    await altPress();
    expect(ids()).toEqual(["highlight"]);
    expect(reachedCanvas).toEqual([]);
    await altPress();
    expect(ids()).toEqual([]);
    expect(reachedCanvas).toEqual(["pointerdown"]);
  });

  it("selects several with Shift and moves, copies and deletes them in one step each", async () => {
    await add(arrow, text);
    await press(150, 100);
    await drag([122, 124], [122, 124], { shiftKey: true });
    expect(ids()).toEqual(["arrow", "text"]);
    await drag([150, 100], [160, 110]);
    expect(markups().map((markup) => markup.points[0])).toEqual([
      { x: 110, y: 110 },
      { x: 130, y: 130 },
    ]);
    await act(async () => session.undo());
    expect(markups()).toEqual([arrow, text]);
    await key("c", "keydown", { ctrlKey: true });
    await key("v", "keydown", { ctrlKey: true });
    expect(markups()).toHaveLength(4);
    expect(ids()).toEqual(
      markups()
        .slice(2)
        .map((markup) => markup.id),
    );
    await key("Delete");
    expect(markups()).toHaveLength(2);
    // A plain press on one of them leaves only that one.
    await press(150, 100);
    await drag([122, 124], [122, 124], { shiftKey: true });
    await press(150, 100);
    expect(ids()).toEqual(["arrow"]);
    await drag([150, 100], [150, 100], { shiftKey: true });
    expect(ids()).toEqual([]);
  });

  it("moves the box of a callout alone, and all of it by its line", async () => {
    await add(callout);
    await drag([210, 305], [220, 315]);
    expect(markups()[0]!.points).toEqual([
      { x: 40, y: 300 },
      { x: 210, y: 310 },
    ]);
    await act(async () => session.undo());
    await press(300, 60);
    await drag([120, 304], [130, 314]);
    expect(markups()[0]!.points).toEqual([
      { x: 50, y: 310 },
      { x: 210, y: 310 },
    ]);
  });

  it("offers the actions of what is pressed, and of what is under it", async () => {
    await add(highlight, text);
    const items = await menu(122, 124);
    expect(items.map((item) => item.id)).toEqual([
      "edit-text",
      "duplicate",
      "copy",
      "front",
      "back",
      "below",
      "delete",
    ]);
    await act(async () => items.find((item) => item.id === "below")!.onSelect());
    expect(ids()).toEqual(["highlight"]);
    await act(async () => items.find((item) => item.id === "back")!.onSelect());
    expect(markups().map((markup) => markup.id)).toEqual(["text", "highlight"]);
    closeViewerContextMenu();
    expect(await menu(400, 20)).toEqual([]);
  });

  it("keeps a half-drawn arrow from opening the menu", async () => {
    await draw("arrow");
    await press(300, 300);
    expect(await menu(300, 300)).toEqual([]);
    await pointer("pointermove", 350, 350);
    await press(350, 350);
    expect(markups()).toEqual([]);
  });

  it("gives up a drag when a second finger arrives", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100, { pointerType: "touch" });
    await pointer("pointermove", 160, 130, { pointerType: "touch" });
    await pointer("pointerdown", 300, 300, {
      pointerType: "touch",
      pointerId: 2,
      isPrimary: false,
    });
    await pointer("pointerup", 160, 130, { pointerType: "touch" });
    expect(markups()).toEqual([arrow]);
  });
});

describe("the markup bar", () => {
  const trigger = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((item) =>
      item.getAttribute("aria-label")?.startsWith(label),
    )!;
  const choose = async (label: string, option: string) => {
    await act(async () => trigger(label).click());
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find(
      (candidate) => candidate.textContent === option,
    )!;
    await act(async () => item.click());
  };

  it("sets the line width of the selected arrow and of the next one, apart from the text", async () => {
    await add(arrow);
    await press(150, 100);
    await choose("Line width", "3 pt");
    expect(markups()[0]!.size).toBeCloseTo(3 / 0.14);
    await act(async () => button("Clear selection").click());
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    await draw("arrow");
    await drag([20, 20], [90, 20]);
    expect(markups()[1]!.size).toBe(markups()[0]!.size);
    await draw("stamp");
    await press(300, 300);
    expect(markups()[2]!.size).toBe(8);
  });

  it("changes the ends of an arrow and back", async () => {
    await add(arrow);
    await press(150, 100);
    await choose("Arrow ends", "Two arrowheads");
    expect(markups()[0]!.ends).toBe("both");
    await choose("Arrow ends", "One arrowhead");
    expect(markups()).toEqual([arrow]);
  });

  it("changes the text being written without closing it", async () => {
    await draw("text");
    await press(50, 60);
    await write("Draft");
    const toggle = button("White background");
    await act(async () => {
      toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      editor()!.blur();
      toggle.click();
    });
    expect(editor()!.value).toBe("Draft");
    // The focus goes on to something else in the app.
    const outside = document.body.appendChild(document.createElement("button"));
    await act(async () => outside.focus());
    outside.remove();
    expect(markups()).toMatchObject([{ text: "Draft", background: true }]);
  });

  it("keeps the text when another tool is chosen, and the tool", async () => {
    await draw("text");
    await press(50, 60);
    await write("Kept");
    await act(async () => workspace.chooseTool("hand"));
    expect(markups()).toMatchObject([{ text: "Kept" }]);
    expect(workspace.activeTool).toBe("hand");
  });

  it("never saves a text into another project", async () => {
    await draw("text");
    await press(50, 60);
    await write("Mine");
    await act(async () => {
      session.loadSession(createEmptySession({ name: "b.pdf", size: 2, lastModified: 2 }, 1));
    });
    await act(async () => workspace.chooseTool("hand"));
    expect(markups()).toEqual([]);
  });

  it("goes back to Select after each markup unless it keeps adding", async () => {
    await draw("stamp");
    await press(40, 50);
    expect(workspace.activeTool).toBe("select");
    await draw("stamp");
    await key("q");
    expect(button("Keep adding").getAttribute("aria-pressed")).toBe("true");
    await press(140, 50);
    await press(240, 50);
    expect(workspace.activeTool).toBe("markup");
    expect(markups()).toHaveLength(3);
  });

  it("steps the size with the keys, for the next markup and for the selected one", async () => {
    await draw("stamp");
    await key(">", "keydown", { shiftKey: true });
    await press(40, 50);
    expect(markups()[0]!.size).toBe(9);
    await key("<", "keydown", { shiftKey: true });
    expect(markups()[0]!.size).toBe(8);
  });

  it("says what the next click does", async () => {
    await draw("callout");
    const hint = () => container.querySelector('[role="toolbar"] [role="status"]')!.textContent;
    expect(hint()).toBe("Click what the note points to");
    await press(50, 60);
    expect(hint()).toBe("Click where the text goes");
  });

  it("shows what several markups share", async () => {
    await add(arrow, {
      ...highlight,
      points: [
        { x: 300, y: 300 },
        { x: 350, y: 350 },
      ],
    });
    await press(150, 100);
    await drag([310, 310], [310, 310], { shiftKey: true });
    expect(container.querySelector('[role="toolbar"] [role="status"]')!.textContent).toBe(
      "2 markups",
    );
    expect(trigger("Color")!.getAttribute("aria-label")).toBe("Color, mixed");
    expect(trigger("Line width")).toBeUndefined();
    await act(async () => button("Delete").click());
    expect(markups()).toEqual([]);
  });

  it("duplicates from the bar beside the original", async () => {
    await add(arrow);
    await press(150, 100);
    await act(async () => button("Duplicate").click());
    expect(markups()).toHaveLength(2);
    expect(markups()[1]!.points[0]!.x).toBeGreaterThan(100);
    expect(getMarkupState().selectedIds).toEqual([markups()[1]!.id]);
  });

  it("deletes, and reopens the text", async () => {
    await add({ ...arrow, id: "text", type: "text", points: [{ x: 50, y: 50 }], text: "Old" });
    await press(52, 54);
    await act(async () => button("Edit text").click());
    expect(editor()!.value).toBe("Old");
    await key("Escape");
    await act(async () => button("Delete").click());
    expect(markups()).toEqual([]);
  });

  it("returns to Select when the tool is closed", async () => {
    await draw("text");
    expect(button("Text").getAttribute("aria-pressed")).toBe("true");
    await act(async () => button("Exit Markup").click());
    expect(workspace.activeTool).toBe("select");
  });
});

describe("copies, keys and text that meet something else", () => {
  const shortcut = async (action: ActionId) => act(async () => runShortcutAction(action));
  const written: Markup = {
    id: "written",
    type: "text",
    points: [{ x: 60, y: 60 }],
    color: "#d92d20",
    size: 10,
    text: "Written",
  };

  const wall: Measurement = {
    id: "wall",
    name: "Wall",
    type: "line",
    calibrationId: "scale",
    points: arrow.points,
    classificationValueIds: [],
    visible: true,
  };

  it("does not paste into another project", async () => {
    await add(arrow);
    await act(async () => selectMarkups(["arrow"]));
    await shortcut("edit.copy");
    expect(getMarkupState().clipboard).not.toBeNull();
    await act(async () => workspace.resetWorkspace());
    await shortcut("edit.paste");
    expect(markups()).toHaveLength(1);
  });

  it("forgets the copied markups when anything else is copied", async () => {
    const copy = () =>
      act(async () => setMarkupState({ clipboard: { pageNumber: 1, markups: [arrow] } }));
    await copy();
    await act(async () => workspace.copyMeasurements(1, []));
    expect(getMarkupState().clipboard).toBeNull();
    await copy();
    await act(async () => workspace.clearMeasurementClipboard());
    expect(getMarkupState().clipboard).toBeNull();
  });

  it("replaces the copied measurements", async () => {
    await add(arrow);
    await act(async () => workspace.copyMeasurements(1, [wall]));
    await act(async () => selectMarkups(["arrow"]));
    await shortcut("edit.copy");
    expect(workspace.measurementClipboard).toBeNull();
    expect(getMarkupState().clipboard?.markups).toEqual([arrow]);
  });

  it("does not paste what is larger than the page", async () => {
    const wide = {
      ...arrow,
      points: [
        { x: 0, y: 10 },
        { x: 900, y: 10 },
      ],
    };
    const clipboard = { pageNumber: 2, markups: [wide] };
    await act(async () => setMarkupState({ clipboard }));
    await shortcut("edit.paste");
    expect(markups()).toEqual([]);
    expect(getMarkupState().clipboard).toBe(clipboard);
    expect(appErrors.map(({ message }) => message)).toEqual([
      "The copied markups are larger than this page.",
    ]);
  });

  it("saves a move with the arrows when the tool changes before the key comes up", async () => {
    await add(arrow);
    await act(async () => selectMarkups(["arrow"]));
    await key("ArrowRight");
    await act(async () => workspace.chooseTool("hand"));
    await key("ArrowRight", "keyup");
    expect(markups()[0]!.points[0]!.x).toBeGreaterThan(100);
  });

  it("confirms the text being written when the bar closes", async () => {
    await add(written);
    await act(async () => setMarkupState({ editing: written, selectedIds: ["written"] }));
    await write("Changed");
    await act(async () => button("Clear selection").click());
    expect(editor()).toBeNull();
    expect(markups()).toMatchObject([{ text: "Changed" }]);
    expect(getMarkupState().selectedIds).toEqual([]);
  });

  it("applies the keys to the text being written, not to the one it replaces", async () => {
    await add(written);
    await act(async () => setMarkupState({ editing: written, selectedIds: ["written"] }));
    await shortcut("markup.larger");
    await shortcut("edit.delete");
    expect(markups()).toEqual([written]);
    await key("Escape");
    expect(markups()).toMatchObject([{ id: "written", text: "Written" }]);
    expect(markups()[0]!.size).toBeGreaterThan(10);
  });
});
