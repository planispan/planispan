// @vitest-environment jsdom

import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../../app/state";
import { createEmptySession, SessionProvider, useSessionState } from "../../app/sessionState";
import { ThemeProvider } from "../../app/themeState";
import { useWorkspaceState, WorkspaceProvider } from "../../app/workspaceState";
import type { Markup } from "../../types/domain";
import { MarkupBar } from "./MarkupBar";
import { MarkupOverlay } from "./MarkupOverlay";
import { getMarkupState, resetMarkupState, setMarkupState } from "./markupStore";

let root: Root;
let container: HTMLDivElement;
let session: ReturnType<typeof useSessionState>;
let workspace: ReturnType<typeof useWorkspaceState>;
let reachedCanvas: string[];
let labelUnderPointer: boolean;

/** Twice the page size on screen, so page and screen points cannot be mixed up. */
const initialTransform = { zoom: 2, panX: 10, panY: 20 };
let transform = initialTransform;
let redraw: () => void;

function Harness() {
  const [, setDraws] = useState(0);
  const sessionValue = useSessionState();
  const workspaceValue = useWorkspaceState();
  useLayoutEffect(() => {
    session = sessionValue;
    workspace = workspaceValue;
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
            measurementAt={() => labelUnderPointer}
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
  labelUnderPointer = false;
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
    for (const markup of items) session.setMarkup({ pageNumber: 1, markup });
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
      { type: "text", points: [{ x: 50, y: 60 }], size: 8, text: "Check\nthis" },
    ]);
    expect(getMarkupState().selectedId).toBe(markups()[0]!.id);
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
    expect(getMarkupState().selectedId).toBe(markups()[0]!.id);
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
    expect(getMarkupState().selectedId).toBe(markups()[1]!.id);
    await key("Delete");
    expect(markups()).toHaveLength(1);
    expect(getMarkupState().selectedId).toBeNull();
  });

  it("reaches every markup with the brackets", async () => {
    await add(arrow, highlight);
    await act(async () => workspace.chooseTool("markup"));
    const order: (string | null)[] = [];
    for (const name of ["]", "]", "]", "["]) {
      await key(name);
      order.push(getMarkupState().selectedId);
    }
    expect(order).toEqual(["arrow", "highlight", "arrow", "highlight"]);
  });

  it("drops a drag whose release was lost, by leaving the window or by a button already up", async () => {
    await add(arrow);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 130);
    await act(async () => window.dispatchEvent(new Event("blur")));
    await pointer("pointermove", 190, 160);
    await pointer("pointerup", 190, 160);
    await pointer("pointerdown", 150, 100);
    await pointer("pointermove", 160, 130);
    await pointer("pointermove", 170, 140, { buttons: 0 });
    await pointer("pointerup", 170, 140);
    expect(markups()).toEqual([arrow]);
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
    labelUnderPointer = true;
    await press(150, 150);
    expect(reachedCanvas).toEqual(["pointerdown"]);
    labelUnderPointer = false;
    await press(150, 150);
    expect(getMarkupState().selectedId).toBe("highlight");
  });

  it("gives way when a measurement is selected", async () => {
    await add(arrow);
    await press(150, 100);
    await act(async () => workspace.selectMeasurement("wall"));
    expect(getMarkupState().selectedId).toBeNull();
  });
});

describe("the markup bar", () => {
  it("changes the size of the selected markup and of the next one", async () => {
    await add(arrow);
    await press(150, 100);
    await act(async () => button("Larger").click());
    expect(markups()[0]!.size).toBe(12.5);
    await act(async () => button("Clear selection").click());
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    await draw("stamp");
    await act(async () => button("Smaller").click());
    await press(300, 300);
    expect(markups()[1]!.size).toBeCloseTo(16 / 1.25 / 2);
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
