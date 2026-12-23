/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseSelectOption } from "../components/ui/selectTestUtils";
import { stubDialogMethods } from "../test/domTestUtils";
import type { ClassificationCatalog, Measurement, PageState } from "../types/domain";
import TakeoffClassificationsDialog, {
  type TakeoffClassificationsDialogProps,
} from "./TakeoffClassificationsDialog";

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "house",
      name: "House",
      archived: false,
      values: [
        { id: "living", name: "Living", archived: false },
        { id: "kitchen", name: "Kitchen", archived: false },
      ],
    },
  ],
};

const pages: Record<number, PageState> = {
  1: {
    pageNumber: 1,
    activeCalibrationId: "cal-1",
    nextCalibrationNumber: 2,
    calibrations: [
      {
        id: "cal-1",
        name: "Site 1:100",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 100, y: 0 },
        referenceDistanceMm: 10000,
      },
    ],
    measurements: [
      {
        id: "m-1",
        type: "rectangle",
        name: "Living room",
        calibrationId: "cal-1",
        classificationValueIds: ["living"],
        visible: true,
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 30 },
          { x: 0, y: 30 },
        ],
      },
      {
        id: "m-2",
        type: "line",
        name: "Kitchen counter",
        calibrationId: "cal-1",
        classificationValueIds: ["kitchen"],
        visible: true,
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
        ],
      },
    ],
    nextMeasurementNumber: {
      line: 2,
      polyline: 1,
      polygon: 1,
      rectangle: 2,
      ellipse: 1,
      cloud: 1,
      count: 1,
    },
  },
};

let container: HTMLDivElement;
let root: Root;
let restoreDialogMethods: () => void;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  restoreDialogMethods = stubDialogMethods();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  restoreDialogMethods();
  container.remove();
});

function createProps(
  overrides: Partial<TakeoffClassificationsDialogProps> = {},
): TakeoffClassificationsDialogProps {
  return {
    initialTab: "takeoff",
    pages,
    catalog,
    rates: [
      {
        valueId: "living",
        derivation: null,
        price: { amount: 100, unit: "m²", basis: "area" },
      },
    ],
    currency: "EUR",
    displayUnit: "m",
    decimalPlaces: 2,
    areaDisplay: "auto",
    measureClouds: false,
    pageLabelOverrides: { 1: "A-101" },
    sourcePageLabels: null,
    onOpenMeasurement: vi.fn(),
    onCreateDimension: vi.fn(),
    onRenameDimension: vi.fn(),
    onDeleteDimension: vi.fn(),
    onArchiveDimension: vi.fn(),
    onRestoreDimension: vi.fn(),
    onCreateValue: vi.fn(),
    onRenameValue: vi.fn(),
    onDeleteValue: vi.fn(),
    onArchiveValue: vi.fn(),
    onRestoreValue: vi.fn(),
    onSetValueRates: vi.fn(() => true),
    onApplyTemplate: vi.fn(() => true),
    onClose: vi.fn(),
    ...overrides,
  };
}

function submitName(label: string, name: string) {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const form = input.form!;
  act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  return form.querySelector('[role="alert"]')?.textContent;
}

function clickAction(label: string, value?: string) {
  if (value)
    act(() =>
      container
        .querySelector<HTMLButtonElement>(`button[aria-label="Actions for ${value}"]`)!
        .click(),
    );
  const choices = value
    ? document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    : container.querySelectorAll<HTMLButtonElement>("button");
  const button = [...choices].find((item) => item.textContent?.trim() === label);
  if (!button) throw new Error(`Missing action: ${label}`);
  act(() => button.click());
}

describe("TakeoffClassificationsDialog", () => {
  it("renders Takeoff KPI cards, distribution bars, and expandable breakdown rows", () => {
    const props = createProps();
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));

    expect(container.textContent).toContain("Total area");
    expect(container.textContent).toContain("Estimated cost");
    expect(container.textContent).toContain("Distribution by Cost");
    expect(container.textContent).toContain("Share");

    const livingToggle = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.includes("Living"),
    )!;
    act(() => livingToggle.click());

    const sourceButton = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.includes("Living room"),
    )!;
    act(() => sourceButton.click());
    expect(props.onClose).toHaveBeenCalledOnce();
    expect(props.onOpenMeasurement).toHaveBeenCalledWith(1, "m-1");
  });

  it("supports switching between Classification, Page, and Type breakdowns in Takeoff", () => {
    const props = createProps();
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));

    const groupByTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Group takeoff by"]',
    )!;
    expect(groupByTrigger.textContent).toBe("Classification");
    act(() => groupByTrigger.click());
    const typeOption = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ).find((option) => option.textContent === "Type")!;
    act(() => typeOption.click());
    expect(container.textContent).toContain("Rectangle");
    expect(container.textContent).toContain("Line");
  });

  it("notes that classification rows may not add up to Total when several dimensions have rates", () => {
    const note = "may not add up to it";
    const rates = createProps().rates;
    act(() => root.render(<TakeoffClassificationsDialog {...createProps()} />));
    expect(container.textContent).not.toContain(note);

    const twoDimensions: ClassificationCatalog = {
      dimensions: [
        ...catalog.dimensions,
        {
          id: "finish",
          name: "Finish",
          archived: false,
          values: [{ id: "paint", name: "Paint", archived: false }],
        },
      ],
    };
    const props = createProps({
      catalog: twoDimensions,
      rates: [...rates, { ...rates[0]!, valueId: "paint" }],
    });
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));
    expect(container.textContent).toContain(note);
  });

  it("falls back to Page grouping when the last classification dimension is removed", () => {
    const props = createProps();
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="Group takeoff by"]')!
        .textContent,
    ).toBe("Classification");

    act(() =>
      root.render(<TakeoffClassificationsDialog {...props} catalog={{ dimensions: [] }} />),
    );
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="Group takeoff by"]')!
        .textContent,
    ).toBe("Page");
  });

  it("switches tabs cleanly and supports dimension/value creation in Classifications", () => {
    const props = createProps({ initialTab: "classifications" });
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));

    expect(container.textContent).toContain("Living");
    expect(container.textContent).toContain("Kitchen");
    expect(container.textContent).toContain("Edit rates");

    submitName("New dimension name", " Trade ");
    expect(props.onCreateDimension).toHaveBeenCalledExactlyOnceWith("Trade");
    submitName("Add value to House", " Bathroom ");
    expect(props.onCreateValue).toHaveBeenCalledExactlyOnceWith("house", "Bathroom");

    const templatesTab = container.querySelector<HTMLButtonElement>("#studio-tab-templates")!;
    act(() => templatesTab.click());
    expect(container.querySelector('input[aria-label="Search templates"]')).not.toBeNull();
  });

  it("explains invalid names on the Classifications tab without sending edits", () => {
    const source = structuredClone(catalog);
    source.dimensions.push({ id: "cafe", name: "Café", archived: true, values: [] });
    const props = createProps({ initialTab: "classifications", catalog: source });
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));
    const dimError = "A dimension with this name already exists.";
    const valueError = "A value with this name already exists.";
    expect(submitName("New dimension name", " ")).toBe("Enter a dimension name.");
    expect(submitName("New dimension name", " CAFE\u0301 ")).toBe(dimError);
    expect(submitName("Add value to House", " ")).toBe("Enter a value name.");
    expect(submitName("Add value to House", " KITCHEN ")).toBe(valueError);
    expect(props.onCreateDimension).not.toHaveBeenCalled();
    expect(props.onCreateValue).not.toHaveBeenCalled();
    clickAction("Rename");
    expect(submitName("Rename dimension", "  ")).toBe("Enter a name.");
    expect(submitName("Rename dimension", " CAFE\u0301 ")).toBe(dimError);
    expect(props.onRenameDimension).not.toHaveBeenCalled();
    submitName("Rename dimension", " House ");
    expect(props.onRenameDimension).not.toHaveBeenCalled();
    clickAction("Rename", "Living");
    expect(submitName("Rename value", " ")).toBe("Enter a name.");
    expect(submitName("Rename value", "kitchen")).toBe(valueError);
    expect(props.onRenameValue).not.toHaveBeenCalled();
    submitName("Rename value", " Dining ");
    expect(props.onRenameValue).toHaveBeenCalledExactlyOnceWith("house", "living", "Dining");
  });

  it.each([
    ["Rename dimension", undefined],
    ["Rename value", "Living"],
  ])("cancels only the edit when Escape is pressed in %s", (label, row) => {
    const props = createProps({ initialTab: "classifications" });
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));
    clickAction("Rename", row);
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => input.dispatchEvent(escape));
    // Unprevented, the browser would go on to cancel the whole native dialog.
    expect(escape.defaultPrevented).toBe(true);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(container.querySelector(`input[aria-label="${label}"]`)).toBeNull();
  });

  it("routes archive and restore to the right IDs when the catalog changes", () => {
    const props = createProps({ initialTab: "classifications" });
    const render = (source: ClassificationCatalog) =>
      act(() => root.render(<TakeoffClassificationsDialog {...props} catalog={source} />));
    render(catalog);
    clickAction("Archive", "Living");
    expect(props.onArchiveValue).toHaveBeenCalledExactlyOnceWith("house", "living");
    const archivedValue = structuredClone(catalog);
    archivedValue.dimensions[0]!.values[0]!.archived = true;
    render(archivedValue);
    clickAction("Restore", "Living");
    expect(props.onRestoreValue).toHaveBeenCalledExactlyOnceWith("house", "living");
    render(catalog);
    clickAction("Archive");
    expect(props.onArchiveDimension).toHaveBeenCalledExactlyOnceWith("house");
    render({ dimensions: [{ ...catalog.dimensions[0]!, archived: true }] });
    expect(container.querySelector('input[aria-label="Add value to House"]')).toBeNull();
    clickAction("Restore");
    expect(props.onRestoreDimension).toHaveBeenCalledExactlyOnceWith("house");
    expect(props.onDeleteValue).not.toHaveBeenCalled();
    expect(props.onDeleteDimension).not.toHaveBeenCalled();
  });
});

describe("TakeoffClassificationsDialog takeoff totals and studio actions", () => {
  // 100 page units are 10 m. m-1 is a 4 x 3 m rectangle, m-2 a 5 m line, m-3 a 2 m line.
  const base = pages[1]!;
  const extraLine: Measurement = {
    id: "m-3",
    type: "line",
    name: "Skirting",
    calibrationId: "cal-1",
    visible: true,
    classificationValueIds: ["living"],
    points: [
      { x: 0, y: 10 },
      { x: 20, y: 10 },
    ],
  };
  const threePages = {
    1: { ...base, measurements: [...base.measurements, extraLine] },
  };

  function render(overrides: Partial<TakeoffClassificationsDialogProps> = {}) {
    const props = createProps({ pages: threePages, ...overrides });
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));
    return props;
  }

  function tableRows() {
    return [...container.querySelectorAll("table tr")]
      .slice(1)
      .map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
  }

  function chooseGrouping(label: string) {
    chooseSelectOption(
      container.querySelector<HTMLButtonElement>('button[aria-label="Group takeoff by"]')!,
      label,
    );
  }

  function barRows() {
    return [...container.querySelectorAll('[aria-label="Takeoff distribution"] li')].map((row) =>
      [...row.querySelectorAll("span")].map((cell) => cell.textContent),
    );
  }

  function button(label: string) {
    const found = [...document.querySelectorAll("button")].find(
      (item) => item.getAttribute("aria-label") === label || item.textContent?.trim() === label,
    );
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  }

  function search(text: string) {
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Filter dimensions"]',
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function dimensionNames() {
    return [...container.querySelectorAll('[aria-label="Classification dimensions"] button')].map(
      (item) => item.firstElementChild!.textContent,
    );
  }

  it("breaks the totals down by the dimension it was opened from", () => {
    const trade = { ...catalog.dimensions[0]!, id: "trade", name: "Trade", values: [] };
    render({
      catalog: { dimensions: [...catalog.dimensions, trade] },
      initialDimensionId: "trade",
    });
    const chosen = container.querySelector('[aria-label="Classification dimension"]');
    expect(chosen?.textContent).toBe("Trade");
  });

  it("totals each classification value, page and type from the same measurements", () => {
    render();
    const total = ["Total", "—", "7.00 m", "14.00 m", "12.00 m²", "1200.00 EUR"];
    expect(tableRows()).toEqual([
      ["Living", "—", "2.00 m", "14.00 m", "12.00 m²", "1200.00 EUR"],
      ["Kitchen", "—", "5.00 m", "—", "—", "—"],
      total,
    ]);

    chooseGrouping("Page");
    expect(tableRows()).toEqual([
      ["A-101", "—", "7.00 m", "14.00 m", "12.00 m²", "1200.00 EUR"],
      total,
    ]);

    chooseGrouping("Type");
    expect(tableRows()).toEqual(
      expect.arrayContaining([
        ["Line", "—", "7.00 m", "—", "—", "—"],
        ["Rectangle", "—", "—", "14.00 m", "12.00 m²", "1200.00 EUR"],
        total,
      ]),
    );
  });

  it("ranks the distribution by the chosen metric with each group's share", () => {
    render();
    expect(barRows()).toEqual([["Living", "1200.00 EUR", "100%"]]);

    act(() => button("Length").click());
    // 5 of 7 m and 2 of 7 m, largest first although Living is listed first.
    expect(barRows()).toEqual([
      ["Kitchen", "5.00 m", "71%"],
      ["Living", "2.00 m", "29%"],
    ]);
    expect(button("Length").getAttribute("aria-pressed")).toBe("true");
    expect(button("Cost").getAttribute("aria-pressed")).toBe("false");
  });

  it("reports measurements without a scale as excluded and leaves them out of totals", () => {
    const orphan = { ...extraLine, id: "m-4", calibrationId: "missing" };
    render({ pages: { 1: { ...base, measurements: [...base.measurements, orphan] } } });

    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "1 measurement was excluded because it cannot be calculated.",
    );
    expect(container.textContent).toContain("1 excluded");
    expect(tableRows().at(-1)![2]).toBe("5.00 m");
  });

  it("shows only the empty message when the project has no measurements", () => {
    render({ pages: { 1: { ...base, measurements: [] } } });
    expect(container.textContent).toContain("No measurements in this project yet.");
    expect(container.querySelector("table")).toBeNull();
  });

  it("does not let sources be opened while navigation is blocked", () => {
    const props = render({ navigationBlocked: true });
    const toggle = button("Living");
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const source = button("Living roomA-101");
    expect(source.disabled).toBe(true);
    act(() => source.click());
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.onOpenMeasurement).not.toHaveBeenCalled();
    act(() => toggle.click());
    expect(container.textContent).not.toContain("Living room");
  });

  it("filters dimensions by dimension or value name, ignoring case and accents", () => {
    const finishes = {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [{ id: "paint", name: "Pâint", archived: false }],
    };
    render({
      initialTab: "classifications",
      catalog: { dimensions: [...catalog.dimensions, finishes] },
    });
    expect(dimensionNames()).toEqual(["House", "Trade"]);
    search(" PAINT ");
    expect(dimensionNames()).toEqual(["Trade"]);
    search("hou");
    expect(dimensionNames()).toEqual(["House"]);
    search("zzz");
    expect(dimensionNames()).toEqual([]);
    search("");
    expect(dimensionNames()).toEqual(["House", "Trade"]);
  });

  it("deletes the selected dimension and value by their ids", () => {
    const props = render({ initialTab: "classifications" });
    clickAction("Delete", "Kitchen");
    expect(props.onDeleteValue).toHaveBeenCalledExactlyOnceWith("house", "kitchen");
    clickAction("Delete");
    expect(props.onDeleteDimension).toHaveBeenCalledExactlyOnceWith("house");
  });

  it("blocks every catalog edit while disabled", () => {
    render({ initialTab: "classifications", disabled: true });
    for (const label of ["Rename", "Archive", "Delete", "Add dimension", "Add value"]) {
      expect(button(label).disabled).toBe(true);
    }
    expect(button("Actions for Living").disabled).toBe(true);
    expect(() => button("Edit rates")).toThrow();
  });

  it("describes each value's rates and opens the rates of the chosen value", () => {
    render({
      initialTab: "classifications",
      rates: [
        {
          valueId: "living",
          derivation: { source: "area", factorMm: 200 },
          price: { amount: 3, unit: "m³", basis: "derived" },
          wastePercent: 10,
          slopeFactor: 1.2,
        },
      ],
    });
    const cells = tableRows().map((row) => row.slice(1, 4));
    expect(cells).toEqual([
      ["Volume × 0.20 m", "+10% waste · ×1.2 slope", "3.00 EUR/m³"],
      ["—", "—", "—"],
    ]);

    act(() => button("Set rates").click());
    const titles = [...document.querySelectorAll("dialog")].map((dialog) => dialog.textContent);
    expect(titles).toHaveLength(2);
    expect(titles[1]).toContain("Kitchen");
    expect(titles[1]).not.toContain("Living");
  });

  it("sets a value color from the project colors and clears it", () => {
    const colored = structuredClone(catalog);
    colored.dimensions[0]!.values[0]!.color = "#123456";
    const onSetValueColor = vi.fn();
    render({ initialTab: "classifications", catalog: colored, onSetValueColor });

    act(() => button("Set color for Kitchen").click());
    expect(button("Clear color").disabled).toBe(true);
    act(() => button("Use #123456").click());
    expect(onSetValueColor).toHaveBeenCalledExactlyOnceWith("house", "kitchen", "#123456");

    onSetValueColor.mockClear();
    act(() => button("Set color for Kitchen").click());
    act(() => button("Color for Living: #123456").click());
    act(() => button("Clear color").click());
    expect(onSetValueColor).toHaveBeenCalledExactlyOnceWith("house", "living", null);
  });

  it("moves between workspace tabs with arrows, Home and End", () => {
    render();
    const selected = () => container.querySelector('[role="tab"][aria-selected="true"]')!;
    const press = (key: string) =>
      act(() => {
        selected().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    const visit = (key: string) => {
      press(key);
      expect(document.activeElement).toBe(selected());
      return selected().id.replace("studio-tab-", "");
    };
    expect(visit("ArrowLeft")).toBe("templates");
    expect(visit("ArrowRight")).toBe("takeoff");
    expect(visit("ArrowRight")).toBe("classifications");
    expect(visit("End")).toBe("templates");
    expect(visit("Home")).toBe("takeoff");
  });
});
