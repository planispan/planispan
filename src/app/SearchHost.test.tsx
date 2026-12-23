/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stubDialogMethods } from "../test/domTestUtils";
import { SearchHost, type SearchContext } from "./SearchHost";

let root: Root;
let container: HTMLDivElement;
let restoreDialogMethods = () => {};
const getContext = vi.fn(
  () =>
    ({
      sourcePageLabels: null,
      projects: [],
      activeProjectId: null,
      commands: [],
      state: {
        session: null,
        activeTool: "select",
        selectedMeasurementIds: [],
        canUndo: false,
        canRedo: false,
        canPaste: false,
        toolAvailability: {},
        selectionBlocked: {},
      },
      navigation: {},
    }) as unknown as SearchContext,
);

const render = (disabled: boolean, plan: object | null = null) =>
  act(() => root.render(<SearchHost disabled={disabled} plan={plan} getContext={getContext} />));
const dialogs = () => document.querySelectorAll("dialog").length;

async function press() {
  await act(async () => {
    (document.querySelector("[role=combobox]") ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await Promise.resolve();
  });
}

beforeEach(async () => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  getContext.mockClear();
  await import("../features/search/SearchDialog");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  restoreDialogMethods();
});

it("opens and closes with its shortcut and reads the app only when it opens", async () => {
  render(false);
  expect(getContext).not.toHaveBeenCalled();
  await press();
  await vi.waitFor(() => expect(dialogs()).toBe(1));
  expect(getContext).toHaveBeenCalledOnce();
  await press();
  expect(dialogs()).toBe(0);
});

it("stays closed while a plan loads", async () => {
  render(true);
  await press();
  expect(dialogs()).toBe(0);
  expect(getContext).not.toHaveBeenCalled();
});

it("closes when another plan opens under it", async () => {
  render(false, { name: "a" });
  await press();
  await vi.waitFor(() => expect(dialogs()).toBe(1));
  render(false, { name: "b" });
  expect(dialogs()).toBe(0);
});
