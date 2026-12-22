/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClassificationCatalog, Measurement, PageState } from "../../types/domain";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import { scaleDisplayMetadata } from "../viewer/scaleDisplay";
import { chooseSelectOption } from "../../components/ui/selectTestUtils";
import { MeasurementDetails, type MeasurementDetailsProps } from "./MeasurementDetails";
import { getSelectedCountItem, setSelectedCountItem } from "./countItemFocus";
import { useMeasurementFillOpacityPreview } from "./measurementFocus";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const firstMeasurement: Measurement = {
  id: "line-1",
  type: "line",
  name: "Hallway",
  calibrationId: "historical",
  classificationValueIds: ["electrical"],
  visible: true,
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ],
};

const secondMeasurement: Measurement = {
  ...firstMeasurement,
  id: "line-2",
  name: "Lobby",
  classificationValueIds: [],
};

const page: PageState = {
  pageNumber: 7,
  calibrations: [
    {
      id: "historical",
      name: "Original scale",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 1000,
    },
    {
      id: "active",
      name: "Current active scale",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 5000,
    },
  ],
  activeCalibrationId: "active",
  nextCalibrationNumber: 3,
  measurements: [firstMeasurement, secondMeasurement],
  nextMeasurementNumber: {
    line: 3,
    polyline: 1,
    polygon: 1,
    rectangle: 1,
    ellipse: 1,
    cloud: 1,
    count: 1,
  },
};

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [{ id: "electrical", name: "Electrical", archived: false }],
    },
  ],
};

function createProps(overrides: Partial<MeasurementDetailsProps> = {}): MeasurementDetailsProps {
  return {
    page,
    measurement: firstMeasurement,
    displayUnit: "m",
    areaDisplay: "auto",
    measurementDecimalPlaces: 2,
    catalog,
    returnModule: "takeoff",
    onBack: vi.fn(),
    onSaveNote: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
}

function renderDetails(props: MeasurementDetailsProps) {
  act(() => root!.render(<MeasurementDetails key={props.measurement.id} {...props} />));
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = container?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`Button ${label} was not rendered.`);
  return button;
}

function propertyValue(label: string) {
  const cells = container!.querySelectorAll("dl dt");
  return Array.from(cells).find((cell) => cell.textContent === label)?.nextElementSibling
    ?.textContent;
}

function key(target: Element, name: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  });
}

function openProperties(name = firstMeasurement.name) {
  act(() => buttonByLabel(`Properties for ${name}`).click());
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.open = false;
    };
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  setSelectedCountItem(null);
  if (root) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("MeasurementDetails", () => {
  it("bounds a 5000-item count and preserves global indices when paging and moving", () => {
    const count: Measurement = {
      ...firstMeasurement,
      type: "count",
      calibrationId: null,
      points: Array.from({ length: 5000 }, (_, index) => ({ x: index, y: 0 })),
    };
    const target: Measurement = {
      ...count,
      id: "target",
      name: "Target",
      points: [{ x: 0, y: 0 }],
    };
    const props = createProps({
      measurement: count,
      page: { ...page, measurements: [count, target] },
      onRemoveCountItem: vi.fn(),
      onMoveCountItem: vi.fn(),
    });
    renderDetails(props);
    expect(container!.querySelectorAll("[data-count-item-remove]")).toHaveLength(50);
    expect(buttonByLabel("Previous items").disabled).toBe(true);
    act(() => buttonByLabel("Next items").click());
    expect(container!.querySelector('[aria-label="Delete item 51"]')).not.toBeNull();
    expect(container!.querySelector('[aria-label="Delete item 1"]')).toBeNull();
    act(() =>
      container!
        .querySelector<HTMLButtonElement>('[aria-label="Move item 51 to another count"]')!
        .click(),
    );
    const option = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(document.activeElement).toBe(option);
    act(() => option.click());
    expect(props.onMoveCountItem).toHaveBeenCalledWith(50, "target");
    act(() =>
      container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 51"]')!.click(),
    );
    expect(props.onRemoveCountItem).toHaveBeenCalledWith(50);
    renderDetails({ ...props, measurement: { ...count, name: "Renamed" } });
    expect(container!.querySelector('[aria-label="Delete item 51"]')).not.toBeNull();
    act(() => buttonByLabel("Previous items").click());
    expect(container!.querySelector('[aria-label="Delete item 1"]')).not.toBeNull();
  });

  it("clamps the last item page after removal and focuses the nearest remaining item", () => {
    let frame: FrameRequestCallback | undefined;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frame = callback;
      return 1;
    });
    try {
      const count: Measurement = {
        ...firstMeasurement,
        type: "count",
        calibrationId: null,
        points: Array.from({ length: 51 }, (_, index) => ({ x: index, y: 0 })),
      };
      const props = createProps({ measurement: count, onRemoveCountItem: vi.fn() });
      renderDetails(props);
      act(() => buttonByLabel("Next items").click());
      act(() =>
        container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 51"]')!.click(),
      );
      renderDetails({ ...props, measurement: { ...count, points: count.points.slice(0, 50) } });
      act(() => frame!(0));
      expect(document.activeElement).toBe(
        container!.querySelector('[aria-label="Delete item 50"]'),
      );
      expect(container!.querySelectorAll("[data-count-item-remove]")).toHaveLength(50);
      expect(container!.querySelector('[aria-label="Count items pagination"]')).toBeNull();
    } finally {
      raf.mockRestore();
    }
  });

  it("keeps keyboard focus on the nearest remaining item after removal", () => {
    let frame: FrameRequestCallback | undefined;
    const animationFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frame = callback;
        return 1;
      });
    try {
      const count: Measurement = { ...firstMeasurement, type: "count", calibrationId: null };
      const props = createProps({ measurement: count, onRemoveCountItem: vi.fn() });
      renderDetails(props);
      const remove = container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 2"]')!;
      act(() => {
        remove.focus();
        remove.click();
      });
      renderDetails({ ...props, measurement: { ...count, points: [count.points[0]!] } });
      act(() => frame!(0));
      expect(document.activeElement).toBe(container!.querySelector('[aria-label="Delete item 1"]'));
    } finally {
      animationFrame.mockRestore();
    }
  });

  it("offers direct item addition and a destination menu containing only other counts on this page", () => {
    const onAddCountItems = vi.fn();
    const onMoveCountItem = vi.fn();
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      name: "Plug",
      type: "count",
      calibrationId: null,
    };
    const target: Measurement = { ...count, id: "target", name: "Light", visible: false };
    renderDetails(
      createProps({
        measurement: count,
        page: { ...page, measurements: [count, target, firstMeasurement] },
        onAddCountItems,
        onMoveCountItem,
        onRemoveCountItem: vi.fn(),
      }),
    );
    act(() => buttonByLabel("Add items").click());
    expect(onAddCountItems).toHaveBeenCalledOnce();
    act(() =>
      container!
        .querySelector<HTMLButtonElement>('[aria-label="Move item 2 to another count"]')!
        .click(),
    );
    const menu = document.querySelector('[role="menu"][aria-label="Move item 2 to count"]')!;
    const options = menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    expect(Array.from(options, (option) => option.textContent)).toEqual(["Light (hidden)"]);
    act(() => options[0]!.click());
    expect(onMoveCountItem).toHaveBeenCalledExactlyOnceWith(1, "target");
    expect(document.querySelector('[role="menu"][aria-label="Move item 2 to count"]')).toBeNull();
    expect(container!.querySelectorAll('ul[aria-label="Items in Plug"] li')).toHaveLength(2);
    expect(container!.querySelector('[aria-label="Delete item 2"] svg')).not.toBeNull();
  });

  it("renames a count item inline: Enter commits, Escape cancels, names replace the Item N label", () => {
    const onRenameCountItem = vi.fn();
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      name: "Plug",
      type: "count",
      calibrationId: null,
      itemNames: ["North wall"],
    };
    renderDetails(
      createProps({ measurement: count, onRenameCountItem, onRemoveCountItem: vi.fn() }),
    );
    const rows = () => container!.querySelectorAll('ul[aria-label="Items in Plug"] li');
    expect(rows()[0]!.textContent).toContain("North wall");
    expect(rows()[1]!.textContent).toContain("Item 2");

    const type = (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const editor = () =>
      container!.querySelector<HTMLInputElement>('input[aria-label="Name of item 2"]');

    act(() => buttonByLabel("Rename item 2").click());
    expect(editor()).not.toBeNull();
    expect(document.activeElement).toBe(editor());
    type(editor()!, "Kitchen");
    act(() =>
      editor()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(onRenameCountItem).not.toHaveBeenCalled();
    expect(editor()).toBeNull();

    act(() => buttonByLabel("Rename item 2").click());
    type(editor()!, "Kitchen");
    act(() => editor()!.form!.requestSubmit());
    expect(onRenameCountItem).toHaveBeenCalledExactlyOnceWith(1, "Kitchen");
    expect(editor()).toBeNull();
  });

  it("drops an open item rename when the measurement changes", () => {
    const onRenameCountItem = vi.fn();
    const first: Measurement = {
      ...firstMeasurement,
      id: "count-a",
      name: "A",
      type: "count",
      calibrationId: null,
      itemNames: [],
    };
    const second: Measurement = { ...first, id: "count-b", name: "B" };
    const props = createProps({
      measurement: first,
      onRenameCountItem,
      onRemoveCountItem: vi.fn(),
    });
    act(() => root!.render(<MeasurementDetails {...props} />));
    act(() => buttonByLabel("Rename item 1").click());
    expect(container!.querySelector('input[aria-label="Name of item 1"]')).not.toBeNull();

    act(() => root!.render(<MeasurementDetails {...props} measurement={second} />));

    expect(container!.querySelector('input[aria-label="Name of item 1"]')).toBeNull();
    expect(onRenameCountItem).not.toHaveBeenCalled();
  });

  it("opens on the picked item and follows toolbar navigation across pages", () => {
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      type: "count",
      calibrationId: null,
      points: Array.from({ length: 55 }, (_, x) => ({ x, y: 1 })),
    };
    setSelectedCountItem({ measurementId: count.id, index: 51 });
    renderDetails(createProps({ measurement: count, onRemoveCountItem: vi.fn() }));
    const picked = () => container!.querySelector('li[data-selected="true"]')?.textContent;
    expect(picked()).toContain("Item 52");
    act(() => setSelectedCountItem({ measurementId: count.id, index: 0 }));
    expect(picked()).toContain("Item 1");
  });

  it("picks a count item when its row is clicked and marks the item picked on the plan", () => {
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      name: "Plug",
      type: "count",
      calibrationId: null,
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    };
    renderDetails(
      createProps({
        measurement: count,
        onRemoveCountItem: vi.fn(),
        onRenameCountItem: vi.fn(),
      }),
    );
    const rows = () =>
      container!.querySelectorAll<HTMLElement>('ul[aria-label="Items in Plug"] li');
    expect(rows()[1]!.dataset.selected).toBeUndefined();

    act(() => rows()[1]!.click());
    expect(getSelectedCountItem()).toEqual({ measurementId: "count", index: 1 });
    expect(rows()[1]!.dataset.selected).toBe("true");
    expect(rows()[0]!.dataset.selected).toBeUndefined();

    // A button inside the row keeps its own job and does not re-pick another item.
    act(() => buttonByLabel("Rename item 1").click());
    expect(getSelectedCountItem()).toEqual({ measurementId: "count", index: 1 });
  });

  it("disables transfers when no other count is available and respects blocked editing", () => {
    const count: Measurement = { ...firstMeasurement, type: "count", calibrationId: null };
    const onAddCountItems = vi.fn();
    renderDetails(
      createProps({
        measurement: count,
        page: { ...page, measurements: [count] },
        onAddCountItems,
        onMoveCountItem: vi.fn(),
        onRemoveCountItem: vi.fn(),
        addCountItemsDisabledReason: "Show this count before adding items",
      }),
    );
    expect(
      container!.querySelector<HTMLButtonElement>('[aria-label="Move item 1 to another count"]')!
        .disabled,
    ).toBe(true);
    act(() => buttonByLabel("Add items").click());
    expect(onAddCountItems).not.toHaveBeenCalled();
    renderDetails(
      createProps({
        measurement: count,
        onRemoveCountItem: vi.fn(),
        assignmentDisabled: true,
      }),
    );
    expect(
      container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 1"]')!.disabled,
    ).toBe(true);
  });

  it("shows Count properties without unavailable scale warnings", () => {
    renderDetails(
      createProps({
        measurement: {
          ...firstMeasurement,
          type: "count",
          calibrationId: null,
          points: [{ x: 20, y: 30 }],
        },
      }),
    );
    expect(container!.textContent).toContain("1 item");
    expect(container!.textContent).not.toContain("Scale unavailable");
    expect(container!.textContent).not.toContain("Unavailable");
    expect(container!.querySelector('button[aria-label="Save note"]')).toBeNull();
  });

  it("removes an individual Count item and uses deletion for the last item", () => {
    const onRemoveCountItem = vi.fn();
    const onDelete = vi.fn();
    const count: Measurement = {
      ...firstMeasurement,
      type: "count",
      calibrationId: null,
      points: [
        { x: 20, y: 30 },
        { x: 60, y: 70 },
      ],
    };
    renderDetails(createProps({ measurement: count, onRemoveCountItem, onDelete }));
    expect(container!.textContent).toContain("2 items");
    expect(container!.textContent).not.toMatch(/\b(?:named|unnamed)\b/i);
    act(() => container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 2"]')!.click());
    expect(onRemoveCountItem).toHaveBeenCalledExactlyOnceWith(1);
    expect(onDelete).not.toHaveBeenCalled();
    renderDetails(
      createProps({
        measurement: { ...count, points: [count.points[0]!] },
        onRemoveCountItem,
        onDelete,
      }),
    );
    act(() => container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 1"]')!.click());
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("derives result and linked scale from the selected measurement, not the active scale", () => {
    renderDetails(createProps());
    openProperties();

    expect(container?.textContent).toContain("Hallway");
    expect(container?.textContent).toContain("1.00 m");
    expect(container?.textContent).toContain(
      `Original scale · ${scaleDisplayMetadata(page.calibrations[0]!).ratioLabel}`,
    );
    expect(container?.textContent).not.toContain("Current active scale");
    expect(container?.querySelector("h3")?.textContent).not.toBe("Measurement");
    expect(container?.textContent).toContain("Uniform");
    expect(container?.textContent).toContain("7");
    const summary = container?.querySelector<HTMLElement>("[data-measurement-summary]");
    expect(summary).toBeTruthy();
    expect(summary?.textContent).toContain("Length");
    expect(summary?.textContent).toContain("1.00 m");
    expect(summary?.textContent).not.toContain("Hallway");
    expect(container?.textContent).not.toContain("Organization");
    const backButton = buttonByLabel("Back to takeoff");
    expect(backButton.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(backButton.hasAttribute("data-measurement-details-back")).toBe(true);
  });

  it("reports a missing linked scale without using the current active scale", () => {
    renderDetails(createProps({ page: { ...page, calibrations: [page.calibrations[1]!] } }));
    openProperties();
    expect(container!.textContent).toContain("No scale");
    expect(propertyValue("Scale")).toBe("Scale unavailable");
    expect(container!.querySelector("[data-measurement-summary]")?.textContent).toContain(
      "Scale unavailable",
    );
    expect(container!.textContent).not.toContain("Current active scale");
    expect(container!.textContent).not.toContain("5.00 m");
  });

  it("uses the linked X/Y reference for the horizontal component", () => {
    const corrected: PageState = {
      ...page,
      calibrations: [
        {
          id: "historical",
          name: "Survey",
          mode: "xy",
          xReference: { start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, referenceDistanceMm: 2500 },
          yReference: { start: { x: 0, y: 0 }, end: { x: 0, y: 10 }, referenceDistanceMm: 3500 },
        },
      ],
      activeCalibrationId: "historical",
    };
    renderDetails(createProps({ page: corrected }));
    openProperties();
    expect(container!.textContent).toContain("X/Y");
    expect(propertyValue("Scale")).toBe("Survey · X 1:708.66 · Y 1:992.13");
    expect(container!.querySelector("[data-measurement-summary]")?.textContent).toContain("2.50 m");
  });

  it("updates an existing measurement value when display precision changes", () => {
    renderDetails(createProps({ measurementDecimalPlaces: 2 }));
    expect(container?.textContent).toContain("1.00 m");

    renderDetails(createProps({ measurementDecimalPlaces: 3 }));
    expect(container?.textContent).toContain("1.000 m");
  });

  it("shows architectural linear values and acres in Details", () => {
    const polygon: Measurement = {
      ...firstMeasurement,
      id: "acre-polygon",
      type: "polygon",
      name: "Acre polygon",
      points: [
        { x: 0, y: 0 },
        { x: 66, y: 0 },
        { x: 66, y: 660 },
        { x: 0, y: 660 },
      ],
    };
    const baseCalibration = page.calibrations[0]!;
    if (baseCalibration.mode !== "uniform") throw new Error("Expected uniform calibration.");
    const acrePage: PageState = {
      ...page,
      calibrations: [
        {
          ...baseCalibration,
          end: { x: 1, y: 0 },
          referenceDistanceMm: 1524 / 5,
        },
        page.calibrations[1]!,
      ],
      measurements: [polygon],
    };

    renderDetails(
      createProps({
        page: acrePage,
        measurement: polygon,
        displayUnit: "ft-in",
        areaDisplay: "ac",
      }),
    );

    const summary = container?.querySelector<HTMLElement>("[data-measurement-summary]");
    expect(summary?.textContent).not.toContain("Acre polygon");
    expect(summary?.textContent).toContain("Area");
    expect(summary?.textContent).toContain("1.00 ac");
    expect(summary?.textContent).toContain("Perimeter");
    expect(summary?.textContent).toContain("1452'");
  });

  it("keeps a long linked scale name recoverable while allowing visual truncation", () => {
    const longScaleName = "Architectural presentation scale for the complete east wing";
    const longScalePage: PageState = {
      ...page,
      calibrations: page.calibrations.map((calibration) =>
        calibration.id === "historical" ? { ...calibration, name: longScaleName } : calibration,
      ),
    };

    renderDetails(createProps({ page: longScalePage }));

    const scaleValue = Array.from(container?.querySelectorAll<HTMLElement>("dd") ?? []).find(
      (candidate) => candidate.textContent?.startsWith(longScaleName),
    );
    expect(scaleValue?.title).toBe(
      `${longScaleName} · ${scaleDisplayMetadata(longScalePage.calibrations[0]!).ratioLabel}`,
    );
  });

  it("reflects a renamed linked scale without changing the measurement calibration link or value", () => {
    renderDetails(createProps());
    const originalValue = "1.00 m";
    expect(container?.textContent).toContain("Original scale");
    expect(container?.textContent).toContain(originalValue);

    const renamedPage: PageState = {
      ...page,
      calibrations: page.calibrations.map((calibration) =>
        calibration.id === firstMeasurement.calibrationId
          ? { ...calibration, name: "Original scale revised" }
          : calibration,
      ),
    };
    renderDetails(createProps({ page: renamedPage }));

    expect(container?.textContent).toContain("Original scale revised");
    expect(container?.textContent).toContain(originalValue);
    expect(firstMeasurement.calibrationId).toBe("historical");
  });

  it("wires Back and Visibility while removing Organization", () => {
    const props = createProps({
      onToggleVisibility: vi.fn(),
    });
    renderDetails(props);

    act(() => buttonByLabel("Back to takeoff").click());
    expect(container!.querySelector('[aria-label^="Locate "]')).toBeNull();
    act(() => buttonByLabel("Hide Hallway").click());

    expect(props.onBack).toHaveBeenCalledOnce();
    expect(props.onToggleVisibility).toHaveBeenCalledOnce();
    expect(container?.textContent).not.toContain("Organization");
    expect(container?.textContent).not.toContain("Edit geometry");
  });

  it("supports scale reassignment when a page has multiple scales", () => {
    const onAssignCalibration = vi.fn();
    renderDetails(createProps({ onAssignCalibration }));
    const trigger = container!.querySelector<HTMLButtonElement>("button[data-select-trigger]");
    expect(trigger).not.toBeNull();
    act(() => trigger!.click());
    const options = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    );
    act(() => options[1]!.click());
    expect(onAssignCalibration).toHaveBeenCalledWith("active");
  });

  it("refreshes the note after undo and redo without discarding drafts on unrelated updates", () => {
    const props = createProps({ measurement: { ...firstMeasurement, note: "Saved" } });
    renderDetails(props);
    const textarea = container!.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        textarea,
        "Draft",
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    renderDetails({ ...props, measurement: { ...props.measurement, name: "Renamed" } });
    expect(textarea.value).toBe("Draft");
    renderDetails({ ...props, measurement: firstMeasurement });
    expect(textarea.value).toBe("");
    expect(container?.querySelector('button[aria-label="Save note"]')).toBeNull();
    renderDetails(props);
    expect(textarea.value).toBe("Saved");
  });

  it("autosaves an editable measurement note on debounce, blur, and Cmd/Ctrl+Enter without a Save button", () => {
    vi.useFakeTimers();
    try {
      const props = createProps({
        measurement: { ...firstMeasurement, note: "Existing note" },
      });
      renderDetails(props);

      const textarea = container?.querySelector<HTMLTextAreaElement>("textarea");
      if (!textarea) throw new Error("Measurement note editor was not rendered.");
      expect(textarea.value).toBe("Existing note");
      expect(textarea.getAttribute("aria-label")).toBe("Note");
      expect(container?.textContent).not.toContain("Note or description");
      expect(container?.querySelector('button[aria-label="Save note"]')).toBeNull();

      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        setter?.call(textarea, "Check the ceiling height.");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(props.onSaveNote).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(props.onSaveNote).toHaveBeenCalledWith("Check the ceiling height.");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["fire ", "fire\n"])(
    "keeps the typed %j draft when its own autosave returns",
    (draft) => {
      vi.useFakeTimers();
      try {
        let measurement: Measurement = firstMeasurement;
        const onSaveNote = vi.fn((note: string) => {
          measurement = { ...measurement, note: note.trim() };
          renderDetails(createProps({ measurement, onSaveNote }));
        });
        renderDetails(createProps({ measurement, onSaveNote }));
        const textarea = container!.querySelector<HTMLTextAreaElement>("textarea")!;
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value",
        )!.set!;

        act(() => {
          setter.call(textarea, draft);
          textarea.dispatchEvent(new Event("input", { bubbles: true }));
        });
        act(() => vi.advanceTimersByTime(350));

        expect(textarea.value).toBe(draft);
        expect(container!.querySelector('[role="status"]')?.textContent).toBe("Saved");
        act(() => vi.advanceTimersByTime(1000));
        act(() => root!.unmount());
        root = null;
        expect(onSaveNote).toHaveBeenCalledExactlyOnceWith(draft);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("flushes note edits on blur and avoids redundant saves when only outer spaces change", () => {
    const props = createProps({ measurement: { ...firstMeasurement, note: "Existing note" } });
    renderDetails(props);
    const textarea = container!.querySelector<HTMLTextAreaElement>("textarea")!;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
          textarea,
          value,
        );
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });

    type("Existing note  ");
    act(() => {
      textarea.focus();
      textarea.blur();
    });
    expect(props.onSaveNote).not.toHaveBeenCalled();

    type("Updated note");
    act(() => {
      textarea.focus();
      textarea.blur();
    });
    expect(props.onSaveNote).toHaveBeenCalledWith("Updated note");
  });

  it.each(["polygon", "rectangle", "ellipse"] as const)(
    "separates cutout controls from the outer sides of a %s",
    (type) => {
      const points = [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 10 },
        { x: 0, y: 10 },
      ];
      const hole = points.map(({ x, y }) => ({ x: 2 + x / 4, y: 2 + y / 4 }));
      for (const withHole of [false, true]) {
        renderDetails(
          createProps({
            measurement: {
              ...firstMeasurement,
              type,
              points,
              cutouts: withHole ? [{ type: "rectangle", points: hole }] : [],
            },
            onStartPolygonCutout: vi.fn(),
          }),
        );
        const cuts = container!.querySelector('section[aria-label="Cutouts"]')!;
        expect(cuts.contains(buttonByLabel("Subtract area"))).toBe(true);
        expect(cuts.querySelectorAll("li")).toHaveLength(withHole ? 1 : 0);
        const sides = container!.querySelector('section[aria-label="Segments"]');
        if (type === "ellipse") {
          expect(sides).toBeNull();
        } else {
          expect(sides!.querySelectorAll("li")).toHaveLength(4);
          expect(sides!.querySelector("li:last-child")!.textContent).toContain("1.00 m");
          expect(sides!.querySelector("button")).toBeNull();
        }
      }
    },
  );

  it("writes the angle and the cutout share with the chosen decimal separator", () => {
    setAppPreference("decimalSeparator", "comma");
    try {
      const points = [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 10 },
        { x: 0, y: 10 },
      ];
      renderDetails(createProps());
      expect(container!.textContent).toContain("0,0°");
      renderDetails(
        createProps({
          measurement: {
            ...firstMeasurement,
            type: "polygon",
            points,
            cutouts: [
              {
                type: "polygon",
                points: points.map(({ x, y }) => ({ x: 2 + x / 4, y: 2 + y / 4 })),
              },
            ],
          },
        }),
      );
      expect(container!.textContent).toContain("(6,3%)");
    } finally {
      setAppPreference("decimalSeparator", "point");
    }
  });

  it("flushes a pending note to its original measurement on an in-place switch", () => {
    const first = createProps();
    const next = createProps({ measurement: secondMeasurement });
    act(() => root!.render(<MeasurementDetails {...first} />));
    const editor = container!.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        editor,
        "Check height",
      );
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => root!.render(<MeasurementDetails {...next} />));
    expect(first.onSaveNote).toHaveBeenCalledExactlyOnceWith("Check height");
    expect(next.onSaveNote).not.toHaveBeenCalled();
    expect(editor.value).toBe("");
  });

  it("shows the new measurement when canonical selection changes while Details stays open", () => {
    const props = createProps();
    renderDetails(props);

    renderDetails(createProps({ ...props, measurement: secondMeasurement }));

    expect(container?.textContent).toContain("Lobby");
    expect(container?.getAttribute("aria-label")).toBeNull();
    expect(container?.querySelector('section[aria-label="Details for Lobby"]')).not.toBeNull();
  });

  describe("label position", () => {
    const resetButton = () => buttonByLabel("Reset label position");

    it("keeps the Label row mounted with Reset disabled when auto, and enabled when moved", () => {
      const onResetLabelPosition = vi.fn();
      renderDetails(createProps({ onResetLabelPosition }));
      openProperties();
      expect(propertyValue("Label")).toContain("Auto");
      expect(resetButton().getAttribute("aria-disabled")).toBe("true");
      act(() => resetButton().click());
      expect(onResetLabelPosition).not.toHaveBeenCalled();
      renderDetails(
        createProps({
          measurement: { ...firstMeasurement, labelOffset: { x: 3, y: -2 } },
          onResetLabelPosition,
        }),
      );
      openProperties();
      expect(propertyValue("Label")).toContain("Moved");
      expect(resetButton().getAttribute("aria-disabled")).toBeNull();
      expect(resetButton().disabled).toBe(false);
      act(() => resetButton().click());
      expect(onResetLabelPosition).toHaveBeenCalledOnce();
    });
  });

  describe("universal measurement style", () => {
    it("opens ColorPicker for any measurement type, resets custom color, and changes fill opacity / stroke style", () => {
      const polygon: Measurement = {
        id: "poly-style",
        type: "polygon",
        name: "Slab",
        calibrationId: "historical",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 20, y: 10 },
          { x: 0, y: 10 },
        ],
        color: "#2e9e4f",
        fillOpacity: 0.4,
        strokeStyle: "dashed",
      };
      const onChangeColor = vi.fn();
      const onChangeFillOpacity = vi.fn();
      const onChangeStrokeStyle = vi.fn();
      renderDetails(
        createProps({
          measurement: polygon,
          onChangeColor,
          onChangeFillOpacity,
          onChangeStrokeStyle,
        }),
      );

      expect(buttonByLabel("Reset color").disabled).toBe(false);
      expect(buttonByLabel("Reset fill opacity").disabled).toBe(false);
      expect(buttonByLabel("Reset stroke style").disabled).toBe(false);

      act(() => buttonByLabel("Color: #2e9e4f").click());
      const redSwatch = document.querySelector<HTMLButtonElement>('button[aria-label="Red"]')!;
      act(() => redSwatch.click());
      expect(onChangeColor).toHaveBeenCalledWith("#d92d20");

      act(() => buttonByLabel("Reset color").click());
      expect(onChangeColor).toHaveBeenCalledWith(null);

      act(() => buttonByLabel("Reset fill opacity").click());
      expect(onChangeFillOpacity).toHaveBeenCalledWith(null);

      act(() => buttonByLabel("Reset stroke style").click());
      expect(onChangeStrokeStyle).toHaveBeenCalledWith(null);
    });
  });

  describe("color and stroke edits", () => {
    it("does not call the action when the current stroke style is picked again", () => {
      const onChangeStrokeStyle = vi.fn();
      renderDetails(createProps({ onChangeStrokeStyle }));
      openProperties();

      chooseSelectOption(buttonByLabel("Stroke style"), "Solid");

      expect(onChangeStrokeStyle).not.toHaveBeenCalled();
    });

    it("drops an unconfirmed color when the measurement changes", () => {
      const first = createProps({ onChangeColor: vi.fn() });
      const next = createProps({ measurement: secondMeasurement, onChangeColor: vi.fn() });
      renderDetails(first);
      openProperties();
      act(() => document.querySelector<HTMLButtonElement>('[aria-label^="Color: "]')!.click());
      const hex = document.querySelector<HTMLInputElement>('input[aria-label="Hex color"]')!;
      act(() => {
        hex.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(hex, "#112233");
        hex.dispatchEvent(new Event("input", { bubbles: true }));
      });

      renderDetails(next);
      act(() => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));

      expect(document.querySelector('input[aria-label="Hex color"]')).toBeNull();
      expect(first.onChangeColor).not.toHaveBeenCalled();
      expect(next.onChangeColor).not.toHaveBeenCalled();
    });
  });

  describe("Derived & cost and count batch tools", () => {
    it("shows individual Derived & cost breakdown when assigned value has rates", () => {
      renderDetails(
        createProps({
          rates: [
            {
              valueId: "electrical",
              derivation: { source: "length", factorMm: 2000 },
              price: { amount: 50, basis: "derived", unit: "m²" },
              wastePercent: 10,
            },
          ],
          currency: "EUR",
        }),
      );
      expect(container!.textContent).toContain("Derived & cost");
      expect(container!.textContent).toContain("Derived area:");
      expect(container!.textContent).toContain("Est. cost:");
    });

    it.each([
      ["a sub-cent unit price", "EUR", 0.004, "0.004 EUR/mm", "4.00 EUR"],
      ["three-decimal currencies", "KWD", 1.234, "1.234 KWD/mm", "1234.000 KWD"],
      ["currencies without decimals", "JPY", 100.5, "100.5 JPY/mm", "100500 JPY"],
      ["no currency", null, 0.004, "0.004/mm", "4.00"],
    ])("formats money like the takeoff for %s", (_, currency, amount, price, cost) => {
      renderDetails(
        createProps({
          rates: [
            {
              valueId: "electrical",
              derivation: null,
              price: { amount, basis: "length", unit: "mm" },
            },
          ],
          currency,
        }),
      );
      expect(container!.textContent).toContain(price);
      expect(container!.textContent).toContain(`Est. cost: ${cost}`);
    });

    it("formats money with the configured separators", () => {
      setAppPreference("thousandsSeparator", "point");
      setAppPreference("decimalSeparator", "comma");
      try {
        renderDetails(
          createProps({
            rates: [
              {
                valueId: "electrical",
                derivation: null,
                price: { amount: 1234.5, basis: "length", unit: "mm" },
              },
            ],
            currency: "EUR",
          }),
        );
        expect(container!.textContent).toContain("1.234,50 EUR/mm");
        expect(container!.textContent).toContain("Est. cost: 1.234.500,00 EUR");
      } finally {
        resetAppPreferences();
      }
    });

    it("supports inline search when a count has more than 10 items and batch rename", () => {
      const manyCount: Measurement = {
        id: "count-many",
        type: "count",
        name: "Doors",
        calibrationId: null,
        classificationValueIds: [],
        visible: true,
        points: Array.from({ length: 12 }, (_, i) => ({ x: i * 10, y: 0 })),
      };
      const onRenameCountItems = vi.fn();
      renderDetails(
        createProps({
          measurement: manyCount,
          onRemoveCountItem: vi.fn(),
          onRenameCountItems,
        }),
      );

      act(() => buttonByLabel("Search items").click());
      const searchInput = container!.querySelector<HTMLInputElement>(
        'input[aria-label="Filter count items"]',
      )!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          searchInput,
          "Item 11",
        );
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(container!.querySelectorAll("ul li")).toHaveLength(1);

      act(() => buttonByLabel("Item actions").click());
      const batchItem = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((el) => el.textContent?.includes("Rename sequence"))!;
      act(() => batchItem.click());
      const prefix = container!.querySelector<HTMLInputElement>(
        'input[aria-label="Sequence prefix"]',
      )!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          prefix,
          "D-",
        );
        prefix.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => {
        container!
          .querySelector<HTMLFormElement>('form[aria-label="Rename items in sequence"]')!
          .requestSubmit();
      });
      expect(onRenameCountItems).toHaveBeenCalledWith(
        Array.from({ length: 12 }, (_, i) => `D-${i + 1}`),
      );
    });
  });

  describe("Properties dialog", () => {
    const slab: Measurement = {
      ...firstMeasurement,
      id: "slab",
      name: "Slab",
      type: "polygon",
      classificationValueIds: [],
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 0 },
        { x: 30, y: 40 },
      ],
    };
    const dialog = () => container!.querySelector("dialog")!;
    const opacity = () =>
      container!.querySelector<HTMLInputElement>('input[aria-label="Fill opacity"]')!;
    const button = (text: string) =>
      Array.from(dialog().querySelectorAll("button")).find((el) => el.textContent === text);
    const slide = (value: string) =>
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(opacity(), value);
        opacity().dispatchEvent(new Event("input", { bubbles: true }));
      });

    function OpacityPreview() {
      return <output>{useMeasurementFillOpacityPreview("slab") ?? "none"}</output>;
    }

    it.each([
      ["pointer release", () => new MouseEvent("pointerup", { bubbles: true })],
      ["key release", () => new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true })],
      ["blur", () => new FocusEvent("focusout", { bubbles: true })],
    ])("previews fill opacity and commits it once on %s", (_, event) => {
      const onChangeFillOpacity = vi.fn();
      const props = createProps({ measurement: slab, onChangeFillOpacity });
      act(() =>
        root!.render(
          <>
            <MeasurementDetails {...props} />
            <OpacityPreview />
          </>,
        ),
      );
      openProperties(slab.name);
      const preview = () => container!.querySelector(":scope > output")!.textContent;

      slide("70");
      expect(preview()).toBe("0.7");
      expect(dialog().textContent).toContain("70%");
      expect(onChangeFillOpacity).not.toHaveBeenCalled();

      act(() => void opacity().dispatchEvent(event()));
      act(() => void opacity().dispatchEvent(event()));
      expect(preview()).toBe("none");
      expect(onChangeFillOpacity).toHaveBeenCalledExactlyOnceWith(0.7);
    });

    it("discards an unconfirmed fill opacity when Escape closes the dialog", () => {
      const onChangeFillOpacity = vi.fn();
      renderDetails(
        createProps({
          measurement: { ...slab, fillOpacity: 0.4 } as Measurement,
          onChangeFillOpacity,
        }),
      );
      openProperties(slab.name);
      slide("90");

      key(dialog(), "Escape");
      expect(dialog().open).toBe(false);
      openProperties(slab.name);

      expect(opacity().value).toBe("40");
      expect(onChangeFillOpacity).not.toHaveBeenCalled();
    });

    it("emits the newly picked stroke style", () => {
      const onChangeStrokeStyle = vi.fn();
      renderDetails(createProps({ onChangeStrokeStyle }));
      openProperties();
      chooseSelectOption(buttonByLabel("Stroke style"), "Dashed");
      expect(onChangeStrokeStyle).toHaveBeenCalledExactlyOnceWith("dashed");
    });

    it("shows default style values as not resettable", () => {
      renderDetails(
        createProps({
          measurement: slab,
          onChangeColor: vi.fn(),
          onChangeFillOpacity: vi.fn(),
          onChangeStrokeStyle: vi.fn(),
        }),
      );
      openProperties(slab.name);

      expect(buttonByLabel("Color: Default")).not.toBeNull();
      for (const name of ["color", "fill opacity", "stroke style"]) {
        expect(buttonByLabel(`Reset ${name}`).getAttribute("aria-disabled")).toBe("true");
      }
    });

    it("labels a color inherited from the classification as Auto", () => {
      const [trade] = catalog.dimensions;
      renderDetails(
        createProps({
          measurement: { ...slab, classificationValueIds: ["electrical"] } as Measurement,
          catalog: {
            dimensions: [{ ...trade!, values: [{ ...trade!.values[0]!, color: "#aa2233" }] }],
          },
          colorClassificationDimensionId: "trade",
          onChangeColor: vi.fn(),
        }),
      );
      openProperties(slab.name);
      expect(buttonByLabel("Color: Auto (#aa2233)").textContent).toBe("Auto");
    });

    it.each([
      ["Same type", "type"],
      ["This page", "page"],
      ["Same class", "classification"],
    ])("applies %s with custom values and null for the defaults", (label, scope) => {
      const onApplyStyleBulk = vi.fn();
      renderDetails(
        createProps({
          measurement: {
            ...slab,
            classificationValueIds: ["electrical"],
            color: "#2e9e4f",
            strokeStyle: "dotted",
          } as Measurement,
          onChangeStrokeStyle: vi.fn(),
          onApplyStyleBulk,
        }),
      );
      openProperties(slab.name);
      act(() => button(label)!.click());
      expect(onApplyStyleBulk).toHaveBeenCalledExactlyOnceWith(scope, {
        color: "#2e9e4f",
        fillOpacity: null,
        strokeStyle: "dotted",
      });
    });

    it("leaves fill opacity out of an open shape's style and hides Same class without one", () => {
      const onApplyStyleBulk = vi.fn();
      renderDetails(
        createProps({
          measurement: secondMeasurement,
          onChangeStrokeStyle: vi.fn(),
          onApplyStyleBulk,
        }),
      );
      openProperties(secondMeasurement.name);
      expect(button("Same class")).toBeUndefined();
      act(() => button("Same type")!.click());
      expect(onApplyStyleBulk.mock.calls[0]![1]).toStrictEqual({ color: null, strokeStyle: null });
    });

    it("closes and deletes the measurement", () => {
      const props = createProps();
      renderDetails(props);
      openProperties();
      act(() => button("Delete")!.click());
      expect(dialog().open).toBe(false);
      expect(props.onDelete).toHaveBeenCalledOnce();
    });

    const stats = () =>
      Object.fromEntries(
        Array.from(dialog().querySelectorAll('section[aria-label="Geometry"] dt')).map((term) => [
          term.textContent,
          term.nextElementSibling!.textContent,
        ]),
      );

    // The linked scale is 100 mm per page unit.
    it.each<[Measurement["type"], Measurement["points"], Record<string, string>]>([
      [
        "line",
        [
          { x: 0, y: 0 },
          { x: 30, y: 40 },
        ],
        { ΔX: "3.00 m", ΔY: "4.00 m", Angle: "53.1°" },
      ],
      [
        "polyline",
        slab.points,
        { Segments: "2", Longest: "4.00 m", Shortest: "3.00 m", Average: "3.50 m" },
      ],
      ["polygon", slab.points, { Vertices: "3", "Bounding box": "3.00 m × 4.00 m" }],
      ["rectangle", [...slab.points, { x: 0, y: 40 }], { "Width × Height": "3.00 m × 4.00 m" }],
    ])("lists the geometry of a %s", (type, points, expected) => {
      renderDetails(createProps({ measurement: { ...slab, type, points } as Measurement }));
      openProperties(slab.name);
      expect(stats()).toEqual(expected);
    });
  });

  describe("revision cloud without measures", () => {
    const cloud: Measurement = {
      id: "cloud-1",
      type: "cloud",
      name: "Cloud 1",
      calibrationId: "historical",
      classificationValueIds: [],
      visible: true,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ],
    };
    const summary = () => container!.querySelector("[data-measurement-summary]");
    const scaleCell = () =>
      Array.from(container!.querySelectorAll("dl > div")).find(
        (cell) => cell.querySelector("dt")?.textContent === "Scale",
      );

    it("shows Markup · Not measured and no zero when the project does not measure clouds", () => {
      renderDetails(createProps({ measurement: cloud }));

      expect(summary()?.textContent).toContain("Markup");
      expect(summary()?.textContent).toContain("Not measured");
      expect(container!.textContent).not.toContain("P 0");
      expect(container!.textContent).not.toContain("Repair required");
      expect(container!.textContent).not.toContain("m²");
    });

    it("shows None as the scale of a cloud drawn without one, even when clouds are measured", () => {
      const free: Measurement = { ...cloud, calibrationId: null } as Measurement;
      renderDetails(createProps({ measurement: free, measureClouds: true }));
      openProperties(cloud.name);

      expect(summary()?.textContent).toContain("Not measured");
      expect(scaleCell()?.querySelector("dd")?.textContent).toBe("None");
      expect(container!.textContent).not.toContain("Scale unavailable");
    });

    it("shows the area and perimeter of a cloud with a scale when clouds are measured", () => {
      renderDetails(createProps({ measurement: cloud, measureClouds: true }));
      openProperties(cloud.name);

      expect(summary()?.textContent).toMatch(/m²/);
      expect(scaleCell()?.querySelector("dd")?.textContent).toContain("Original scale");
    });
  });

  it("opens a measurement that needs repair so its enclosing cutout can be removed", () => {
    const corners = (min: number, max: number) => [
      { x: min, y: min },
      { x: max, y: min },
      { x: max, y: max },
      { x: min, y: max },
    ];
    const enclosed: Measurement = {
      ...firstMeasurement,
      id: "slab",
      type: "polygon",
      name: "Slab",
      points: corners(35, 65),
      cutouts: [{ type: "ellipse", points: corners(0, 100) }],
    };
    const onRemovePolygonCutout = vi.fn();
    renderDetails(
      createProps({
        measurement: enclosed,
        rates: [
          {
            valueId: "electrical",
            derivation: null,
            price: { basis: "perimeter", amount: 5, unit: "m" },
          },
        ],
        onRemovePolygonCutout,
      }),
    );

    const summary = container!.querySelector('[aria-label="Measurement summary"]')!;
    expect(summary.textContent).toContain("Repair required");
    expect(summary.textContent).not.toContain("m²");
    act(() => buttonByLabel("Remove cutout 1").click());
    expect(onRemovePolygonCutout).toHaveBeenCalledExactlyOnceWith(0);

    openProperties("Slab");
    expect(document.querySelector("dialog[open]")?.textContent).toContain("Vertices");
    expect(document.querySelector("dialog[open]")?.textContent).not.toContain("Est. cost");
  });
});
