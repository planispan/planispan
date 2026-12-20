/* @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColorPicker } from "./ColorPicker";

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

describe("ColorPicker", () => {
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

    expect(container!.textContent).toContain("Low contrast on white paper");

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
