/* @vitest-environment jsdom */
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColorPicker } from "./ColorPicker";
import { Popover } from "./Popover";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

function renderPicker(props: React.ComponentProps<typeof ColorPicker>) {
  act(() => root!.render(<ColorPicker {...props} />));
}

const field = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;

function type(input: HTMLInputElement, value: string) {
  act(() => {
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function key(target: Element, type: "keydown" | "keyup", name: string, shiftKey = false) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent(type, { key: name, shiftKey, bubbles: true }));
  });
}

const slider = (name: string) =>
  container!.querySelector<HTMLDivElement>(`[role="slider"][aria-label="${name}"]`)!;

/** A slider laid out at (10, 20), 200 × 100 px, as jsdom has no layout. */
function laidOutSlider(name: string) {
  const element = slider(name);
  element.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 100 }) as DOMRect;
  return element;
}

function pointer(target: Element, type: string, clientX: number, clientY = 20) {
  // A synthetic event has no active pointer, so a real `setPointerCapture` would throw.
  target.setPointerCapture = () => undefined;
  target.releasePointerCapture = () => undefined;
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));
  });
}

function openTab(name: string) {
  act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!.click());
}

describe("ColorPicker", () => {
  it("does not commit when the HEX field is left or confirmed without an edit", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#258a88", onCommit });
    const hex = field("Hex color");

    act(() => hex.focus());
    key(hex, "keydown", "Enter");
    act(() => hex.blur());
    type(hex, "#000000");
    type(hex, "#258a88");
    act(() => hex.blur());

    expect(onCommit).not.toHaveBeenCalled();
  });

  it.each([
    ["RGB", "R", "128"],
    ["HSL", "H", "128"],
  ])("previews %s typing and commits once on blur", (tab, channel, text) => {
    const onCommit = vi.fn();
    renderPicker({ value: "#258a88", onCommit });
    openTab(tab);
    const input = field(channel);

    type(input, "1");
    type(input, "12");
    type(input, text);
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe(text);

    key(input, "keydown", "Enter");
    act(() => input.blur());
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("restores an emptied channel without committing", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#258a88", onCommit });
    openTab("RGB");
    const input = field("R");

    type(input, "1");
    type(input, "");
    expect(input.value).toBe("");
    act(() => input.blur());

    expect(input.value).toBe("37");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it.each(["Saturation and brightness", "Hue"])("commits once per held arrow key on %s", (name) => {
    const onCommit = vi.fn();
    renderPicker({ value: "#258a88", onCommit });
    const slider = container!.querySelector(`[aria-label="${name}"]`)!;

    key(slider, "keydown", "Enter");
    key(slider, "keydown", "ArrowLeft");
    key(slider, "keydown", "ArrowLeft");
    expect(onCommit).not.toHaveBeenCalled();
    key(slider, "keyup", "ArrowLeft");
    key(slider, "keydown", "Enter");

    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("pins the current color when its preset is chosen on purpose", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#d92d20", onCommit });
    act(() => container!.querySelector<HTMLButtonElement>('button[aria-label="Red"]')!.click());
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("#d92d20");
  });

  it.each([
    ["commits a typed color when a press outside closes the popover", "outside", 1],
    ["discards a typed color when Escape closes the popover", "escape", 0],
  ])("%s", (_, way, commits) => {
    const onCommit = vi.fn();
    act(() =>
      root!.render(
        <StrictMode>
          <Popover trigger="Color" defaultOpen>
            <ColorPicker value="#258a88" onCommit={onCommit} />
          </Popover>
        </StrictMode>,
      ),
    );
    const hex = field("Hex color");
    type(hex, "#112233");

    if (way === "escape") key(hex, "keydown", "Escape");
    else act(() => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));

    expect(field("Hex color")).toBeNull();
    expect(onCommit).toHaveBeenCalledTimes(commits);
  });

  it("renders HSV controls, palette, project colors, and commits hex changes", () => {
    const onCommit = vi.fn();
    renderPicker({
      value: "#258a88",
      projectColors: ["#aa2233", "#258a88"],
      onCommit,
    });

    expect(container!.querySelector('[aria-label="Saturation and brightness"]')).not.toBeNull();
    expect(container!.querySelector('[aria-label="Hue"]')).not.toBeNull();
    expect(container!.querySelector('[aria-label="Project colors"]')).not.toBeNull();

    const hexInput = container!.querySelector<HTMLInputElement>('input[aria-label="Hex color"]')!;
    expect(hexInput.value).toBe("#258a88");

    const redSwatch = container!.querySelector<HTMLButtonElement>('button[aria-label="Red"]')!;
    act(() => redSwatch.click());
    expect(onCommit).toHaveBeenCalledWith("#d92d20");
    expect(hexInput.value).toBe("#d92d20");
  });

  it("supports HEX, RGB, and HSL input modes and warns on low contrast", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#ffffcc", onCommit });

    expect(container!.textContent).toContain("Low contrast 1.0:1");

    const rgbTab = [...container!.querySelectorAll("button")].find((b) => b.textContent === "RGB")!;
    act(() => rgbTab.click());
    expect(container!.querySelector('input[aria-label="R"]')).not.toBeNull();

    const hslTab = [...container!.querySelectorAll("button")].find((b) => b.textContent === "HSL")!;
    act(() => hslTab.click());
    expect(container!.querySelector('input[aria-label="H"]')).not.toBeNull();

    const hexTab = [...container!.querySelectorAll("button")].find((b) => b.textContent === "HEX")!;
    act(() => hexTab.click());
    const hexInput = container!.querySelector<HTMLInputElement>('input[aria-label="Hex color"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(hexInput, "#abc");
      hexInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      hexInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onCommit).toHaveBeenCalledWith("#aabbcc");
  });

  it("supports keyboard adjustment on the Hue slider", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#ff0000", onCommit });
    const hue = container!.querySelector<HTMLDivElement>('[aria-label="Hue"]')!;
    act(() => {
      hue.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      hue.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]![0]).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("hides EyeDropper when unsupported and renders it when available", () => {
    renderPicker({ value: "#258a88", onCommit: vi.fn() });
    expect(container!.querySelector('button[aria-label="Pick color from plan"]')).toBeNull();

    const original = (window as unknown as { EyeDropper?: unknown }).EyeDropper;
    (window as unknown as { EyeDropper?: unknown }).EyeDropper = class {
      async open() {
        return { sRGBHex: "#114477" };
      }
    };
    try {
      renderPicker({ value: "#258a88", onCommit: vi.fn() });
      expect(container!.querySelector('button[aria-label="Pick color from plan"]')).not.toBeNull();
    } finally {
      if (original === undefined) delete (window as unknown as { EyeDropper?: unknown }).EyeDropper;
      else (window as unknown as { EyeDropper?: unknown }).EyeDropper = original;
    }
  });

  it("previews an SV drag, clamps it to the plane and commits once on release", () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => frames.push(callback));
    try {
      const onPreview = vi.fn();
      const onCommit = vi.fn();
      renderPicker({ value: "#ff0000", onPreview, onCommit });
      const plane = laidOutSlider("Saturation and brightness");

      pointer(plane, "pointermove", 10, 20);
      expect(field("Hex color").value).toBe("#ff0000");

      pointer(plane, "pointerdown", 110, 45);
      expect(field("Hex color").value).toBe("#bf6060");
      act(() => frames.splice(0).forEach((frame) => frame(0)));
      expect(onPreview).toHaveBeenCalledExactlyOnceWith("#bf6060");

      pointer(plane, "pointermove", -100, 500);
      expect(field("Hex color").value).toBe("#000000");
      expect(onCommit).not.toHaveBeenCalled();

      pointer(plane, "pointerup", 500, 70);
      expect(onCommit).toHaveBeenCalledExactlyOnceWith("#800000");
      expect(plane.getAttribute("aria-valuetext")).toBe("Saturation 100%, brightness 50%");
    } finally {
      raf.mockRestore();
    }
  });

  it("maps a Hue drag to the track position and ignores moves after release", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#ff0000", onCommit });
    const hue = laidOutSlider("Hue");

    pointer(hue, "pointerdown", 10 + 200 / 3);
    expect(field("Hex color").value).toBe("#00ff00");
    pointer(hue, "pointerup", 10 + (200 * 2) / 3);
    pointer(hue, "pointermove", 10);

    expect(field("Hex color").value).toBe("#0000ff");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("#0000ff");
  });

  it.each([
    ["Saturation and brightness", 210, "#800080"],
    ["Hue", 110, "#00ffff"],
  ])("commits the last dragged color once when the %s drag is cancelled", (name, x, expected) => {
    const onCommit = vi.fn();
    renderPicker({ value: "#ff00ff", onCommit });
    const element = laidOutSlider(name);

    pointer(element, "pointerdown", x, 70);
    pointer(element, "pointercancel", 0);
    pointer(element, "pointercancel", 0);

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it.each([
    ["Saturation and brightness", "ArrowDown", false, "#fc0000"],
    ["Saturation and brightness", "ArrowDown", true, "#f20000"],
    ["Saturation and brightness", "ArrowLeft", true, "#ff0d0d"],
    ["Hue", "ArrowRight", true, "#ff4000"],
    ["Hue", "ArrowUp", true, "#ff4000"],
    ["Hue", "ArrowLeft", true, "#ff0040"],
    ["Hue", "ArrowDown", true, "#ff0040"],
    ["Hue", "End", false, "#ff0004"],
  ])("moves %s with %s (shift: %s) to %s", (name, pressed, shift, expected) => {
    const onCommit = vi.fn();
    renderPicker({ value: "#ff0000", onCommit });

    key(slider(name), "keydown", pressed, shift);
    key(slider(name), "keyup", pressed, shift);

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it("returns the hue to red with Home", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#00ff00", onCommit });
    key(slider("Hue"), "keydown", "Home");
    key(slider("Hue"), "keyup", "Home");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("#ff0000");
  });

  it("does not commit when a key pushes past the edge of the plane", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#ff0000", onCommit });
    const plane = slider("Saturation and brightness");
    for (const pressed of ["ArrowUp", "ArrowRight"]) {
      key(plane, "keydown", pressed);
      key(plane, "keyup", pressed);
    }
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("ignores keyboard, pointer and swatches while disabled", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#ff0000", projectColors: ["#aa2233"], disabled: true, onCommit });

    for (const name of ["Saturation and brightness", "Hue"]) {
      const element = laidOutSlider(name);
      expect(element.tabIndex).toBe(-1);
      key(element, "keydown", "ArrowLeft", true);
      key(element, "keyup", "ArrowLeft", true);
      pointer(element, "pointerdown", 110, 70);
      pointer(element, "pointerup", 110, 70);
    }
    act(() =>
      container!.querySelector<HTMLButtonElement>('button[aria-label="Use #aa2233"]')!.click(),
    );

    expect(field("Hex color").disabled).toBe(true);
    expect(field("Hex color").value).toBe("#ff0000");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("flags an invalid HEX on confirm and never commits the valid prefix typed before it", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#258a88", onCommit });
    const hex = field("Hex color");

    type(hex, "#abc");
    type(hex, "#abcd");
    expect(hex.getAttribute("aria-invalid")).toBeNull();
    key(hex, "keydown", "Enter");
    expect(hex.getAttribute("aria-invalid")).toBe("true");
    act(() => hex.blur());
    expect(hex.value).toBe("#abcd");
    expect(onCommit).not.toHaveBeenCalled();

    type(hex, "  123ABC ");
    expect(hex.getAttribute("aria-invalid")).toBeNull();
    act(() => hex.blur());
    expect(hex.value).toBe("#123abc");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("#123abc");
  });

  it.each([
    ["RGB", "#258a88", "R", "300", "#ff8a88"],
    ["RGB", "#258a88", "G", "-5", "#250088"],
    ["RGB", "#258a88", "B", "0", "#258a00"],
    ["HSL", "#ff0000", "H", "120", "#00ff00"],
    ["HSL", "#ff0000", "S%", "0", "#808080"],
    ["HSL", "#ff0000", "L%", "150", "#ffffff"],
  ])("converts and clamps %s input from %s: %s = %s", (tab, value, channel, text, expected) => {
    const onCommit = vi.fn();
    renderPicker({ value, onCommit });
    openTab(tab);

    type(field(channel), text);
    key(field(channel), "keydown", "Enter");

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it("drops a pending edit when the value changes from outside", () => {
    const onCommit = vi.fn();
    renderPicker({ value: "#258a88", onCommit });
    type(field("Hex color"), "#112233");

    renderPicker({ value: "#d92d20", onCommit });
    expect(field("Hex color").value).toBe("#d92d20");
    act(() => field("Hex color").blur());

    expect(onCommit).not.toHaveBeenCalled();
  });

  it.each([
    ["commits the picked screen color", () => Promise.resolve({ sRGBHex: "#114477" }), 1],
    ["keeps the color when screen picking is dismissed", () => Promise.reject(new Error()), 0],
  ])("%s", async (_, open, commits) => {
    vi.stubGlobal(
      "EyeDropper",
      class {
        open = open;
      },
    );
    try {
      const onCommit = vi.fn();
      renderPicker({ value: "#258a88", onCommit });
      await act(async () =>
        container!
          .querySelector<HTMLButtonElement>('button[aria-label="Pick color from plan"]')!
          .click(),
      );
      expect(onCommit.mock.calls).toEqual(commits ? [["#114477"]] : []);
      expect(field("Hex color").value).toBe(commits ? "#114477" : "#258a88");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
