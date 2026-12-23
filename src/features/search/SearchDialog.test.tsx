/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { performanceSession } from "../../performance/fixtures";
import { stubDialogMethods } from "../../test/domTestUtils";
import * as dispatcher from "../../utils/shortcuts/dispatcher";
import type { SearchNavigation } from "./openSearchTarget";
import { clearRecentResults } from "./recentResults";
import SearchDialog from "./SearchDialog";

let root: Root;
let container: HTMLDivElement;
let restoreDialogMethods = () => {};
let navigation: { [K in keyof SearchNavigation]: ReturnType<typeof vi.fn> };
const onClose = vi.fn();

function render(measurements = 200) {
  const session = performanceSession(measurements);
  act(() =>
    root.render(
      <SearchDialog
        sourcePageLabels={null}
        projects={[]}
        activeProjectId={null}
        commands={[]}
        state={{
          session,
          activeTool: "select",
          selectedMeasurementIds: [],
          canUndo: false,
          canRedo: false,
          canPaste: false,
          toolAvailability: {},
          selectionBlocked: {},
        }}
        navigation={navigation as unknown as SearchNavigation}
        onClose={onClose}
      />,
    ),
  );
}

const input = () => document.querySelector<HTMLInputElement>("[role=combobox]")!;
const options = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
const active = () => document.querySelector("[aria-selected=true]")?.firstElementChild?.textContent;

function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
    await Promise.resolve();
  });
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  clearRecentResults();
  onClose.mockReset();
  navigation = {
    goToPage: vi.fn(() => true),
    selectMeasurement: vi.fn(),
    selectMarkup: vi.fn(),
    openScales: vi.fn(),
    openClassification: vi.fn(),
    openProject: vi.fn(),
    openSetting: vi.fn(),
    openHelp: vi.fn(),
    chooseTool: vi.fn(),
    prepareCount: vi.fn(),
    revealWorkspace: vi.fn(),
    onError: vi.fn(),
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  restoreDialogMethods();
  vi.restoreAllMocks();
});

describe("SearchDialog", () => {
  it("starts in the field and closes before opening the chosen result", async () => {
    render();
    expect(document.activeElement).toBe(input());
    type("medicion 12");
    expect(active()).toBe("Medición 12");
    onClose.mockImplementation(() => expect(navigation.selectMeasurement).not.toHaveBeenCalled());
    await press("Enter");
    expect(onClose).toHaveBeenCalledOnce();
    expect(navigation.selectMeasurement).toHaveBeenCalledWith(1, "m-12");
  });

  it("moves through the results with the arrows and wraps", async () => {
    render();
    type("workspace");
    const titles = options().map((option) => option.firstElementChild!.textContent);
    expect(titles.length).toBeGreaterThan(2);
    await press("ArrowDown");
    expect(active()).toBe(titles[1]);
    expect(input().getAttribute("aria-activedescendant")).toBe(options()[1]!.id);
    await press("ArrowUp");
    await press("ArrowUp");
    expect(input().getAttribute("aria-activedescendant")).toMatch(/-\d+$/);
    expect(active()).not.toBe(titles[0]);
    await press("ArrowDown");
    expect(active()).toBe(titles[0]);
  });

  it("draws only the rows in sight and shows five results of a kind until asked for all", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(1200);
    render(5000);
    // "me" also finds actions and settings, so the measurements are cut short.
    type("me");
    const all = () =>
      options().find((option) => /^Show all .* measurements$/.test(option.textContent ?? ""));
    expect(document.querySelector("[role=status]")?.textContent).toMatch(/^5\d{3} results$/);
    expect(all()?.textContent).toBe("Show all 5,000 measurements");
    act(() => all()!.click());
    expect(all()).toBeUndefined();
    expect(options().length).toBeLessThan(60);
    expect(Number(options()[0]!.getAttribute("aria-setsize"))).toBeGreaterThan(5000);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps the active result in sight when the list is scrolled by hand", async () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(320);
    render();
    type("medicion");
    const list = document.querySelector<HTMLElement>("[role=listbox]")!;
    act(() => {
      list.scrollTop = 1600;
      list.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    // Rows of 32 px and a heading: row 50 is the measurement 49.
    expect(active()).toBe("Medición 49");
    expect(document.getElementById(input().getAttribute("aria-activedescendant")!)).not.toBeNull();
    await press("Enter");
    expect(navigation.selectMeasurement).toHaveBeenCalledWith(1, "m-49");
  });

  it("ignores the Enter that ends a composition", async () => {
    render();
    type("medicion 3");
    await press("Enter", { keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says when nothing matches", async () => {
    render();
    type("zzzz");
    expect(document.querySelector("[role=status]")?.textContent).toBe("Nothing matches “zzzz”.");
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    await press("Enter");
    await press("ArrowDown");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("explains an action that cannot be used now instead of closing", async () => {
    render();
    type("bring to front");
    const [option] = options();
    expect(option!.getAttribute("aria-disabled")).toBe("true");
    expect(option!.textContent).toContain("Select a markup first");
    await press("Enter");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("chooses a tool itself and runs the other actions as their shortcut", async () => {
    const run = vi.spyOn(dispatcher, "runShortcutAction").mockReturnValue(true);
    render();
    type("rectangle");
    await press("Enter");
    expect(navigation.chooseTool).toHaveBeenCalledWith("rectangle");
    expect(run).not.toHaveBeenCalled();
    type("takeoff");
    await press("Enter");
    expect(run).toHaveBeenCalledWith("workspace.takeoff");
    expect(navigation.revealWorkspace).toHaveBeenCalledOnce();
  });

  it("goes to the Count tool before Find similar", async () => {
    const run = vi.spyOn(dispatcher, "runShortcutAction").mockImplementation(() => {
      expect(navigation.prepareCount).toHaveBeenCalledOnce();
      return true;
    });
    render();
    type("find similar");
    await press("Enter");
    expect(run).toHaveBeenCalledWith("count.findSimilar");
  });

  it("says so when nothing takes an action", async () => {
    vi.spyOn(dispatcher, "runShortcutAction").mockReturnValue(false);
    render();
    type("fit width");
    await press("Enter");
    expect(navigation.onError).toHaveBeenCalledWith("Fit width is not available right now.");
  });

  it("opens settings, scales and help where they are", async () => {
    render();
    type("tooltip delay");
    await press("Enter");
    expect(navigation.openSetting).toHaveBeenCalledWith("accessibility", "Tooltip delay");
    type("guide export");
    await press("Enter");
    expect(navigation.openHelp).toHaveBeenCalledWith("export");
    type("escala");
    await press("Enter");
    expect(navigation.openScales).toHaveBeenCalledOnce();
    navigation.goToPage.mockReturnValue(false);
    await press("Enter");
    expect(navigation.openScales).toHaveBeenCalledOnce();
  });

  it("offers the last results first, before typing", async () => {
    render();
    type("medicion 7");
    await press("Enter");
    type("");
    expect(document.querySelector("[role=listbox]")?.textContent).toMatch(/^RecentMedición 7/);
    expect(active()).toBe("Medición 7");
  });

  it("closes with the key that opened it", async () => {
    render();
    await press("k", { ctrlKey: true });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
