/* @vitest-environment jsdom */

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import HelpGuideDialog from "../../app/HelpGuideDialog";
import { SettingsDialog } from "../../app/SettingsDialog";
import { ThemeProvider } from "../../app/themeState";
import { stubDialogMethods, stubMatchMedia } from "../../test/domTestUtils";
import { HELP_TOPICS, SETTINGS_INDEX } from "./searchSettings";

let root: Root;
let container: HTMLDivElement;
let restoreDialogMethods = () => {};

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  stubMatchMedia();
  // jsdom does not implement it.
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockReturnValue(undefined);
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

const render = (dialog: ReactNode) =>
  act(() => root.render(<ThemeProvider>{dialog}</ThemeProvider>));
const tabs = () => [...document.querySelectorAll<HTMLButtonElement>("[role=tab]")];
const tabLabel = (tab: Element) => tab.textContent;

it("lists every setting of every section of the Settings dialog", () => {
  render(
    <SettingsDialog
      onClose={vi.fn()}
      viewSettings={{
        displayUnit: "m",
        areaDisplay: "auto",
        currency: null,
        showLabels: true,
        showMeasurements: true,
        showCalibration: true,
        labelClassificationDimensionId: null,
        colorClassificationDimensionId: null,
        measureClouds: false,
        defaultMeasurementFilters: null,
      }}
      measurementDecimalPlaces={2}
      onViewSettingsChange={vi.fn()}
      onMeasurementDecimalPlacesChange={vi.fn()}
      onKeyboardAuthoringEnabledChange={vi.fn()}
      onRecoveredPlanStartupWorkspaceChange={vi.fn()}
      onConfirmMeasurementDeletionChange={vi.fn()}
      onConfirmValueDeletionChange={vi.fn()}
      onConfirmDimensionDeletionChange={vi.fn()}
      onConfirmScaleDeletionChange={vi.fn()}
    />,
  );
  const onScreen = tabs().map((tab) => {
    act(() => tab.click());
    const rows = document.querySelectorAll<HTMLElement>("[data-setting]");
    return [tabLabel(tab), [...new Set([...rows].map((row) => row.dataset.setting))]];
  });
  expect(onScreen).toEqual(
    SETTINGS_INDEX.map(({ label, settings }) => [label, settings.map(([name]) => name)]),
  );
});

it.each([
  ["accessibility", "Reduce motion"],
  ["shortcuts", "Preset"],
] as const)(
  "goes to a setting of %s, marks it and puts the focus on its control",
  (section, setting) => {
    render(<SettingsDialog onClose={vi.fn()} initialSection={section} initialSetting={setting} />);
    const found = document.querySelectorAll<HTMLElement>("[data-found]");
    expect([...found].map((row) => row.dataset.setting)).toEqual([setting]);
    expect(found[0]!.contains(document.activeElement)).toBe(true);
  },
);

it("lists every topic of the guide, and opens each one", () => {
  render(<HelpGuideDialog onClose={vi.fn()} />);
  expect(tabs().map(tabLabel)).toEqual(HELP_TOPICS.map(({ label }) => label));
  for (const { id, label } of HELP_TOPICS) {
    render(<HelpGuideDialog key={id} initialTopic={id} onClose={vi.fn()} />);
    expect(tabLabel(document.querySelector("[role=tab][aria-selected=true]")!)).toBe(label);
  }
});
