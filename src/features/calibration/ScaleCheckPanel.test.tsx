/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubDialogMethods } from "../../test/domTestUtils";
import type { PageCalibration, Point } from "../../types/domain";
import { ScaleCheckPanel } from "./ScaleCheckPanel";
import { createScaleCheckStore } from "./scaleCheckState";

const calibration: PageCalibration = {
  id: "cal-1",
  name: "Site 1:100",
  mode: "uniform",
  start: { x: 0, y: 0 },
  end: { x: 100, y: 0 },
  referenceDistanceMm: 10000,
};
const page = { pageNumber: 1, activeCalibrationId: "cal-1", calibrations: [calibration] };
const mocks = vi.hoisted(() => ({
  workspaceVersion: 1,
  clearDraft: vi.fn(),
  chooseTool: vi.fn(),
  session: null as unknown,
}));

vi.mock("../../app/sessionState", () => ({
  useSessionState: () => ({ session: mocks.session }),
}));
vi.mock("../../app/workspaceState", () => ({
  useWorkspaceState: () => mocks,
}));

let root: Root;
let container: HTMLDivElement;
let restoreDialogMethods: () => void;
let store: ReturnType<typeof createScaleCheckStore>;

beforeEach(() => {
  restoreDialogMethods = stubDialogMethods();
  mocks.workspaceVersion = 1;
  mocks.clearDraft.mockReset();
  mocks.chooseTool.mockReset();
  mocks.session = {
    currentPage: 1,
    pages: { 1: page },
    settings: { displayUnit: "m", measurementDecimalPlaces: 2 },
  };
  store = createScaleCheckStore();
  store.begin({ pageNumber: 1, activeCalibrationId: "cal-1", workspaceVersion: 1, calibration });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  restoreDialogMethods();
  container.remove();
});

function render() {
  act(() => root.render(<ScaleCheckPanel store={store} />));
}

function select(end: Point) {
  act(() => store.select([{ x: 0, y: 0 }, end]));
}

function submitDistance(value: string) {
  const input = document.querySelector<HTMLInputElement>("#calibration-distance")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("ScaleCheckPanel", () => {
  it("cancels while picking points and returns to the Select tool", () => {
    const fallback = document.createElement("button");
    fallback.setAttribute("data-dialog-focus-fallback", "");
    container.after(fallback);
    try {
      const buttons = [...container.querySelectorAll("button")];
      expect(buttons.map((button) => button.ariaLabel ?? button.textContent)).toEqual([
        "Snap",
        "Ortho",
        "Cancel",
      ]);
      act(() => buttons.at(-1)!.click());
      expect(store.getSnapshot()).toBeNull();
      expect(mocks.clearDraft).toHaveBeenCalledOnce();
      expect(mocks.chooseTool).toHaveBeenCalledExactlyOnceWith("select");
      expect(document.activeElement).toBe(fallback);
      expect(container.querySelector('[aria-label="Check scale controls"]')).toBeNull();
    } finally {
      fallback.remove();
    }
  });

  it("explains points that cannot be compared and forgets the error for new points", () => {
    select({ x: 0, y: 0 });
    submitDistance("5");
    expect(document.querySelector("dialog")?.textContent).toContain(
      "Choose two distinct calibration points.",
    );
    expect(store.getSnapshot()!.referenceDistanceMm).toBeNull();

    select({ x: 50, y: 0 });
    expect(document.querySelector("dialog")?.textContent).not.toContain("Choose two distinct");
  });

  it("keeps viewer input behind the shield while the distance is asked", () => {
    select({ x: 50, y: 0 });
    const shield = container.querySelector('[data-layout-slot="scale-check-interaction-shield"]')!;
    const reached = vi.fn();
    const types = ["pointerdown", "wheel", "keydown", "keyup"];
    types.forEach((type) => document.body.addEventListener(type, reached));

    const events = types.map((type) => new Event(type, { bubbles: true, cancelable: true }));
    act(() => events.forEach((event) => shield.dispatchEvent(event)));

    types.forEach((type) => document.body.removeEventListener(type, reached));
    expect(reached).not.toHaveBeenCalled();
  });

  it("drops a check made before the workspace changed", () => {
    select({ x: 50, y: 0 });
    submitDistance("4");
    expect(container.querySelector('[role="status"]')!.textContent).toContain(
      "Measured distance: 5.00 m. Real distance: 4.00 m.",
    );

    mocks.workspaceVersion = 2;
    render();
    expect(container.querySelector('[role="status"]')!.textContent).toBe("");
    expect(container.querySelector('[role="group"]')).toBeNull();
  });
});
