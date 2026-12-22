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

function key(target: Element, type: "keydown" | "keyup", name: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true }));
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
});
