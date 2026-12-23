import type { SettingsSectionId } from "../../app/SettingsDialog";
import { searchEntry, type SearchEntry } from "./searchIndex";

/** The one setting outside View that is saved with a plan. */
const PROJECT_FILTERS = "Default filters";

/**
 * The name of every setting, by the section that holds it, and other words it is found by. The
 * test of the Settings dialog compares it with the rows on screen, so a new setting cannot be
 * forgotten here.
 */
export const SETTINGS_INDEX: ReadonlyArray<{
  section: SettingsSectionId;
  label: string;
  settings: ReadonlyArray<readonly [label: string, words?: string]>;
}> = [
  {
    section: "view",
    label: "View",
    settings: [
      ["Display unit", "metres feet inches millimetres imperial metric"],
      ["Decimal places", "precision rounding digits"],
      ["Polygon area", "acres"],
      ["Currency", "price money euro dollar"],
      ["Measure clouds", "revision cloud"],
      ["Label classification", "labels"],
      ["Auto-color by classification", "colour colors"],
      ["Labels", "show hide"],
      ["Measurements", "show hide"],
      ["Calibration", "show hide scale reference"],
    ],
  },
  {
    section: "interface",
    label: "Interface",
    settings: [
      ["Appearance", "theme dark light mode"],
      ["Date format"],
      ["Wider sidebar", "panel width"],
      ["Default zoom", "fit page width"],
      ["Zoom step"],
      ["Mouse wheel", "scroll zoom pan"],
      ["Right-click context menu"],
      ["Keyboard drawing and editing", "accessibility"],
      ["Recovered plan workspace", "startup start reopen restore"],
      ["Saved projects shown"],
    ],
  },
  {
    section: "accessibility",
    label: "Accessibility",
    settings: [
      ["Text size", "font larger"],
      ["High contrast"],
      ["Focus ring"],
      ["Larger touch targets", "buttons"],
      ["Show tooltips", "hints"],
      ["Tooltip delay"],
      ["Reduce motion", "animation"],
    ],
  },
  {
    section: "measurements",
    label: "Measurements",
    settings: [
      ["Thousands separator", "number format"],
      ["Decimal separator", "number format comma point"],
      ["Label content", "name value"],
      ["Default unit for new plans", "metres feet"],
    ],
  },
  {
    section: "drawing",
    label: "Drawing",
    settings: [
      ["Snap on by default"],
      ["Snap to plan geometry", "vector lines"],
      ["Ortho on by default", "orthogonal"],
      ["After finishing", "tool select"],
      ["New measurements use", "classification last"],
      ["Finish on double-click"],
      ["Snap sensitivity", "distance"],
      ["Polygon close sensitivity"],
      ["Crosshair cursor"],
      ["Live segment length"],
      ["Duplicate offset"],
      ["Keyboard cursor step"],
      ["Find similar match", "count symbols"],
      ["Find similar rotated symbols", "count"],
    ],
  },
  {
    section: "filters",
    label: "Filters",
    settings: [
      ["Page"],
      ["Type"],
      ["Scale"],
      ["Classification"],
      ["Visibility", "hidden"],
      [PROJECT_FILTERS, "project custom"],
    ],
  },
  {
    section: "canvas",
    label: "Canvas",
    settings: [
      ["Line thickness", "stroke width"],
      ["Fill opacity", "transparency"],
      ["Handle size"],
      ["Label size", "font text"],
      ["Label background"],
      ["Label text"],
      ["Page grid"],
      ["Default measurement color", "colour"],
      ["Default cloud color", "colour"],
      ["Show measurement colors in list", "colour"],
    ],
  },
  {
    section: "confirmations",
    label: "Confirmations",
    settings: [
      ["Confirm before deleting measurements"],
      ["Confirm before deleting scales"],
      ["Confirm before deleting values"],
      ["Confirm before deleting dimensions"],
      ["Confirm before closing unsaved work"],
    ],
  },
  { section: "shortcuts", label: "Shortcuts", settings: [["Preset", "keyboard keys"]] },
  {
    section: "performance",
    label: "Performance",
    settings: [
      ["Maximum zoom"],
      ["Render delay"],
      ["Render quality", "resolution"],
      ["Raster cache", "memory"],
      ["Undo history", "steps"],
      ["Click tolerance"],
      ["Debug overlay"],
      ["Autosave delay", "save"],
      ["Storage used", "disk space"],
    ],
  },
];

/** The topics of the help guide, in its order; its test compares both lists. */
export const HELP_TOPICS: ReadonlyArray<{ id: string; label: string; words: string }> = [
  { id: "open", label: "Open", words: "pdf plan file drop" },
  { id: "scale", label: "Scale", words: "calibrate ratio" },
  { id: "measure", label: "Measure", words: "area length rectangle polygon" },
  { id: "subtract", label: "Subtract", words: "cutout hole area" },
  { id: "count", label: "Count", words: "symbols items find similar" },
  { id: "markups", label: "Markups", words: "text callout arrow highlight stamp annotation" },
  { id: "takeoff", label: "Takeoff", words: "totals classification quantities" },
  { id: "rates", label: "Rates", words: "price cost" },
  { id: "compare", label: "Compare", words: "versions revision overlay" },
  { id: "export", label: "Export", words: "pdf csv excel json" },
];

/** What is saved with a plan needs one. */
export function settingEntries(planOpen: boolean): SearchEntry[] {
  return SETTINGS_INDEX.flatMap(({ section, label, settings }) => {
    const blocked = planOpen ? undefined : "Open a plan first";
    const unavailable = section === "view" ? blocked : undefined;
    return [
      searchEntry({
        id: `setting:${section}`,
        kind: "setting",
        title: `${label} settings`,
        words: "preferences options",
        target: { type: "setting", section },
        unavailable,
      }),
      ...settings.map(([name, words]) =>
        searchEntry({
          id: `setting:${section}:${name}`,
          kind: "setting",
          title: name,
          detail: label,
          words: `${label} settings ${words ?? ""}`,
          target: { type: "setting", section, label: name },
          unavailable: name === PROJECT_FILTERS ? blocked : unavailable,
        }),
      ),
    ];
  });
}

export function helpEntries(): SearchEntry[] {
  return HELP_TOPICS.map(({ id, label, words }) =>
    searchEntry({
      id: `help:${id}`,
      kind: "help",
      title: label,
      detail: "Guide",
      words: `help guide how to ${words}`,
      target: { type: "help", topic: id },
    }),
  );
}
