import type { SavedProjectSummary } from "../../services/persistence";
import type { CurrentSession, Measurement, PageState } from "../../types/domain";
import { measurementPathSpecs } from "../../utils/geometry";
import { MARKUP_LABELS, MARKUP_STAMPS } from "../../utils/markups";
import { effectivePageLabel } from "../../utils/pageLabels";
import type { ActionId } from "../../utils/shortcuts/bindings";
import { createMeasurementViewModel } from "../measurements/measurementViewModels";
import { CATALOG } from "../shortcuts/catalog";
import { actionBlockedReason, type ActionState } from "./openSearchTarget";
import { searchEntry, type SearchEntry } from "./searchIndex";
import { helpEntries, settingEntries } from "./searchSettings";

/** Something the app does that has no shortcut of its own. */
export interface SearchCommand {
  id: string;
  title: string;
  detail?: string;
  words?: string;
  unavailable?: string;
  run: () => void;
}

/** Everything there is to find. */
export interface SearchSources {
  sourcePageLabels: readonly string[] | null;
  projects: readonly SavedProjectSummary[];
  activeProjectId: string | null;
  commands: readonly SearchCommand[];
  /** The open plan, and what the actions depend on to say why one cannot be used now. */
  state: ActionState;
}

/** Other names people give to an action, beyond its label and its description. */
const ACTION_WORDS: Partial<Record<ActionId, string>> = {
  "tool.hand": "move",
  "tool.line": "distance length ruler",
  "tool.polyline": "distance length perimeter",
  "tool.polygon": "area surface room",
  "tool.rectangle": "area surface room",
  "tool.ellipse": "circle area",
  "tool.count": "symbols number quantity",
  "tool.markup": "annotation note comment",
  "tool.calibrate": "add scale new ratio",
  "markup.callout": "annotation comment leader",
  "markup.text": "annotation note",
  "markup.arrow": "annotation",
  "markup.highlight": "annotation marker",
  "mode.orthogonal": "straight right angle",
  "count.findSimilar": "auto automatic symbols",
  "area.subtract": "cutout hole opening",
  "scale.check": "verify",
  "view.compare": "versions revision overlay difference",
  "page.panel": "thumbnails",
  "workspace.takeoff": "totals quantities price",
  "workspace.classifications": "categories dimensions values templates",
  "app.projects": "saved recent open",
  "app.export": "download annotated pdf csv excel xlsx json",
  "app.settings": "preferences options",
  "app.help": "guide getting started",
  "app.toggleTheme": "dark light mode",
};

function actionEntries(state: ActionState): SearchEntry[] {
  return CATALOG.filter(({ id }) => id !== "app.search").map(({ id, label, group, description }) =>
    searchEntry({
      id: `action:${id}`,
      kind: "action",
      title: label,
      detail: description,
      words: `${description} ${group} ${ACTION_WORDS[id] ?? ""}`,
      target: { type: "action", action: id },
      unavailable: actionBlockedReason(id, state) ?? undefined,
    }),
  );
}

/**
 * Entries of the measurements by page list. Measurements and their lists are immutable, so an edit
 * only writes again the measurement it changed and the list of its page.
 */
const measurementEntries = new WeakMap<Measurement, SearchEntry>();
const measurementListEntries = new WeakMap<readonly Measurement[], readonly SearchEntry[]>();

/** Also called for each page of a plan just opened, so the first search has nothing left to do. */
export function pageMeasurementEntries(page: PageState): readonly SearchEntry[] {
  const cached = measurementListEntries.get(page.measurements);
  if (cached) return cached;
  const entries = page.measurements.map((measurement) => {
    let entry = measurementEntries.get(measurement);
    if (!entry) {
      const items = measurement.type === "count" ? (measurement.itemNames ?? []).join(" ") : "";
      entry = searchEntry({
        id: `measurement:${measurement.id}`,
        kind: "measurement",
        title: measurement.name,
        words: `${measurementPathSpecs[measurement.type].label} ${items}`,
        target: { type: "measurement", pageNumber: page.pageNumber, id: measurement.id },
      });
      measurementEntries.set(measurement, entry);
    }
    return entry;
  });
  measurementListEntries.set(page.measurements, entries);
  return entries;
}

function planEntries(
  session: CurrentSession,
  sourcePageLabels: SearchSources["sourcePageLabels"],
): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const pageName = (pageNumber: number) => {
    const label = effectivePageLabel(pageNumber, session.pageLabelOverrides, sourcePageLabels);
    return label.trim() && label !== String(pageNumber)
      ? `Page ${pageNumber} · ${label}`
      : `Page ${pageNumber}`;
  };
  // The open page comes first, so that it wins between equal matches.
  const pageNumbers = Object.keys(session.pages)
    .map(Number)
    .sort((a, b) => Number(b === session.currentPage) - Number(a === session.currentPage) || a - b);
  for (const pageNumber of pageNumbers) {
    for (const entry of pageMeasurementEntries(session.pages[pageNumber]!)) entries.push(entry);
  }
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const count = session.pages[pageNumber]?.measurements.length ?? 0;
    entries.push(
      searchEntry({
        id: `page:${pageNumber}`,
        kind: "page",
        title: pageName(pageNumber),
        words: `p${pageNumber} sheet`,
        detail:
          pageNumber === session.currentPage
            ? "Current page"
            : count
              ? `${count} ${count === 1 ? "measurement" : "measurements"}`
              : undefined,
        target: { type: "page", pageNumber },
      }),
    );
  }
  for (const pageNumber of pageNumbers) {
    const page = session.pages[pageNumber]!;
    for (const { id, name } of page.calibrations) {
      entries.push(
        searchEntry({
          id: `scale:${pageNumber}:${id}`,
          kind: "scale",
          title: name,
          detail: pageName(pageNumber),
          words: "scale calibration ratio",
          target: { type: "scale", pageNumber, id },
        }),
      );
    }
    for (const { id, type, text, stamp } of page.markups ?? []) {
      const written = text?.replace(/\s+/g, " ").trim() || (stamp && MARKUP_STAMPS[stamp]);
      entries.push(
        searchEntry({
          id: `markup:${pageNumber}:${id}`,
          kind: "markup",
          title: written || MARKUP_LABELS[type],
          detail: written
            ? `${MARKUP_LABELS[type]} · ${pageName(pageNumber)}`
            : pageName(pageNumber),
          words: `markup annotation ${MARKUP_LABELS[type]}`,
          target: { type: "markup", pageNumber, id },
          // They are drawn with the measurements; a selected one out of sight could be deleted.
          unavailable: session.settings.showMeasurements
            ? undefined
            : "Turn on View → Measurements first",
        }),
      );
    }
  }
  for (const dimension of session.classificationCatalog.dimensions) {
    const target = { type: "classification", dimensionId: dimension.id } as const;
    const archived = (own: boolean) => (own || dimension.archived ? " · Archived" : "");
    entries.push(
      searchEntry({
        id: `classification:${dimension.id}`,
        kind: "classification",
        title: dimension.name,
        detail: `Dimension${archived(false)}`,
        words: "classification dimension",
        target,
      }),
      ...dimension.values.map((value) =>
        searchEntry({
          id: `classification:${dimension.id}:${value.id}`,
          kind: "classification",
          title: value.name,
          detail: `${dimension.name}${archived(value.archived)}`,
          words: `classification value ${dimension.name}`,
          target,
        }),
      ),
    );
  }
  return entries;
}

export function buildSearchEntries(sources: SearchSources): SearchEntry[] {
  const { projects, activeProjectId, commands, state } = sources;
  const { session } = state;
  const commandEntries = commands.map(({ id, title, detail, words, unavailable, run }) =>
    searchEntry({
      id: `command:${id}`,
      kind: "action",
      title,
      detail,
      words,
      unavailable,
      target: { type: "command", run },
    }),
  );
  return [
    // Without a plan, opening one is the first thing to do.
    ...(session
      ? [...actionEntries(state), ...commandEntries]
      : [...commandEntries, ...actionEntries(state)]),
    ...(session ? planEntries(session, sources.sourcePageLabels) : []),
    ...projects.map((project) =>
      searchEntry({
        id: `project:${project.id}`,
        kind: "project",
        title: project.name,
        detail:
          project.id === activeProjectId
            ? "Open now"
            : project.pageCount === null
              ? undefined
              : `${project.pageCount} ${project.pageCount === 1 ? "page" : "pages"}`,
        words: "project saved plan",
        target: { type: "project", projectId: project.id },
        unavailable:
          project.pageCount === null
            ? "This version cannot read it"
            : project.pdfAvailable
              ? undefined
              : "PDF unavailable",
      }),
    ),
    ...settingEntries(session !== null),
    ...helpEntries(),
  ];
}

/** The value, the page and whether it is hidden, for the measurements on screen. */
export function measurementDetail(
  session: CurrentSession,
  sourcePageLabels: SearchSources["sourcePageLabels"],
  pageNumber: number,
  id: string,
): string {
  const page = session.pages[pageNumber];
  const measurement = page?.measurements.find((candidate) => candidate.id === id);
  if (!page || !measurement) return "";
  const { settings, pageLabelOverrides } = session;
  const { valueLabel } = createMeasurementViewModel(
    page,
    measurement,
    settings.displayUnit,
    false,
    settings.measurementDecimalPlaces,
    settings.areaDisplay,
    undefined,
    settings.measureClouds,
  );
  const label = effectivePageLabel(pageNumber, pageLabelOverrides, sourcePageLabels).trim();
  return [
    valueLabel.replace(/\s*\n\s*/g, " · "),
    `Page ${label || pageNumber}`,
    measurement.visible ? "" : "Hidden",
  ]
    .filter(Boolean)
    .join(" · ");
}
