import type { SettingsSectionId } from "../../app/SettingsDialog";
import type { CurrentSession, Tool } from "../../types/domain";
import type { ActionId } from "../../utils/shortcuts/bindings";
import { runShortcutAction } from "../../utils/shortcuts/dispatcher";
import { CATALOG_BY_ID } from "../shortcuts/catalog";
import { getMarkupState } from "../markups/markupStore";
import {
  getToolAvailabilityState,
  toolRegistry,
  type ToolAvailabilityMap,
} from "../viewer/toolRegistry";
import type { SearchTarget } from "./searchIndex";

/** What the app offers to reach a result. Going to another page can be refused, and says why. */
export interface SearchNavigation {
  goToPage: (pageNumber: number) => boolean;
  selectMeasurement: (pageNumber: number, id: string) => void;
  selectMarkup: (pageNumber: number, id: string) => void;
  openScales: () => void;
  openClassification: (dimensionId: string) => void;
  openProject: (projectId: string) => void;
  openSetting: (section: SettingsSectionId, label?: string) => void;
  openHelp: (topic: string) => void;
  chooseTool: (tool: Tool) => void;
  /** Leaves the Count tool chosen, with its bar on screen. */
  prepareCount: () => void;
  /** Shows the workspace panel, which small windows keep closed. */
  revealWorkspace: () => void;
  onError: (message: string) => void;
}

function openAction(action: ActionId, navigation: SearchNavigation) {
  // With an area selected the tool keys subtract from it. The search names the tool itself.
  const tool = toolRegistry.find((candidate) => candidate.actionId === action);
  // Find similar lives in the bar of the Count tool, which has to be there first.
  if (action === "count.findSimilar") navigation.prepareCount();
  if (tool && tool.id !== "orthogonal" && tool.id !== "snap") navigation.chooseTool(tool.id);
  else if (!runShortcutAction(action))
    navigation.onError(`${CATALOG_BY_ID[action].label} is not available right now.`);
  else if (action.startsWith("workspace.") && action !== "workspace.classifications")
    navigation.revealWorkspace();
}

export function openSearchTarget(target: SearchTarget, navigation: SearchNavigation) {
  switch (target.type) {
    case "action":
      return openAction(target.action, navigation);
    case "command":
      return target.run();
    case "page":
      return void navigation.goToPage(target.pageNumber);
    case "measurement":
      return navigation.selectMeasurement(target.pageNumber, target.id);
    case "markup":
      return navigation.selectMarkup(target.pageNumber, target.id);
    case "scale":
      if (!navigation.goToPage(target.pageNumber)) return;
      navigation.openScales();
      return navigation.revealWorkspace();
    case "classification":
      return navigation.openClassification(target.dimensionId);
    case "project":
      return navigation.openProject(target.projectId);
    case "setting":
      return navigation.openSetting(target.section, target.label);
    case "help":
      return navigation.openHelp(target.topic);
  }
}

export interface ActionState {
  session: CurrentSession | null;
  activeTool: Tool;
  selectedMeasurementIds: readonly string[];
  canUndo: boolean;
  canRedo: boolean;
  /** Measurements were copied. The copied markups are known here. */
  canPaste: boolean;
  toolAvailability: ToolAvailabilityMap;
  /** Why an action on the selected measurement is not available, as its button says it. */
  selectionBlocked: Partial<Record<ActionId, string>>;
}

const NEEDS_SELECTION: ReadonlySet<ActionId> = new Set([
  "edit.copy",
  "edit.delete",
  "edit.duplicate",
]);
const WITHOUT_PLAN: ReadonlySet<ActionId> = new Set([
  "app.projects",
  "app.settings",
  "app.help",
  "app.toggleTheme",
]);

/** Why an action has nothing to act on now, in the words of what to do first; null when it has. */
export function actionBlockedReason(action: ActionId, state: ActionState): string | null {
  const { session, activeTool, selectedMeasurementIds: selected } = state;
  const { selectedIds, clipboard, kind } = getMarkupState();
  const selectedMarkupCount = selectedIds.length;
  if (WITHOUT_PLAN.has(action)) return null;
  if (!session) return "Open a plan first";
  if (action === "edit.undo") return state.canUndo ? null : "Nothing to undo";
  if (action === "edit.redo") return state.canRedo ? null : "Nothing to redo";
  if (action === "edit.paste") return state.canPaste || clipboard ? null : "Nothing copied yet";
  if (NEEDS_SELECTION.has(action))
    return selected.length || selectedMarkupCount
      ? (selected.length && state.selectionBlocked[action]) || null
      : "Select a measurement or a markup first";
  if (action === "markup.keepAdding")
    return activeTool === "markup" ? null : "Choose the Markup tool first";
  if (action === "markup.larger" || action === "markup.smaller")
    return selectedMarkupCount || (activeTool === "markup" && kind !== "highlight")
      ? null
      : "Select a markup first";
  if (action === "markup.bringToFront" || action === "markup.sendToBack")
    return selectedMarkupCount ? null : "Select a markup first";
  const page = session.pages[session.currentPage];
  const only =
    selected.length === 1 ? page?.measurements.find(({ id }) => id === selected[0]) : undefined;
  if (action === "measurement.toggleDetails") return only ? null : "Select a measurement first";
  if (action === "edit.rename") {
    const markup = page?.markups?.find(({ id }) => id === selectedIds[0]);
    const written = markup?.type === "text" || markup?.type === "callout";
    return only || (selectedMarkupCount === 1 && written)
      ? null
      : "Select one measurement or text first";
  }
  if (action === "measurement.toggleVisibility")
    return selected.length > 1 ? null : "Select two or more measurements first";
  if (action === "count.findSimilar") return actionBlockedReason("tool.count", state);
  if (action === "count.addItems")
    return only?.type === "count"
      ? (state.selectionBlocked[action] ?? null)
      : "Select a count first";
  if (action === "area.subtract")
    return only?.type === "polygon" || only?.type === "rectangle" || only?.type === "ellipse"
      ? (state.selectionBlocked[action] ?? null)
      : "Select an area first";
  if (action === "scale.check")
    return page?.activeCalibrationId ? null : "Add a scale to this page first";
  if (action === "page.previous" || action === "page.first")
    return session.currentPage > 1 ? null : "This is the first page";
  if (action === "page.next" || action === "page.last")
    return session.currentPage < session.pageCount ? null : "This is the last page";
  const tool = toolRegistry.find((candidate) => candidate.actionId === action);
  if (!tool) return null;
  const { disabled, disabledReason } = getToolAvailabilityState(tool, state.toolAvailability);
  return disabled ? disabledReason : null;
}
