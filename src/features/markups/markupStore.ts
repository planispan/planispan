import { useSyncExternalStore, type ComponentType } from "react";
import type { ArrowEnds, Markup, MarkupStamp, MarkupType } from "../../types/domain";
import type { MeasurementClipboard } from "../../app/workspaceState";
import type { MarkupOverlayProps } from "./MarkupOverlay";

/**
 * What the user is doing with the markups: which are selected, which text is being written and how
 * the next one will look. The only markup module that ships in the main and viewer chunks; the bar
 * and the overlay load when a page has markups or the tool is chosen.
 */
interface MarkupState {
  kind: MarkupType;
  stamp: MarkupStamp;
  /** The color each kind was last given. */
  colors: Record<MarkupType, string>;
  /** The size the user chose for a kind, in page points; until then it follows the zoom. */
  sizes: Partial<Record<MarkupType, number>>;
  /** Heads of the next arrow, and whether the next text has a background. */
  ends: ArrowEnds | undefined;
  background: true | undefined;
  /** Stays in the tool after each markup, to add several. */
  keepAdding: boolean;
  /** Zoom of the plan, in steps that change the automatic size. */
  zoom: number;
  /** The first point of a two-point markup is placed. */
  drafting: boolean;
  selectedIds: readonly string[];
  /** The text or callout being written; it is not in the session until it is confirmed. */
  editing: Markup | null;
  /** Copied markups, and the copied measurements then: what is copied later replaces them. */
  clipboard: {
    pageNumber: number;
    markups: readonly Markup[];
    over: MeasurementClipboard | null;
  } | null;
  /** What draws the markups, once it has loaded. */
  layer?: { readonly Overlay: ComponentType<MarkupOverlayProps> };
}

const RED = "#d92d20";

let state: MarkupState = {
  kind: "text",
  stamp: "approved",
  colors: { text: RED, callout: RED, arrow: RED, highlight: "#e6b800", stamp: RED },
  sizes: {},
  ends: undefined,
  background: undefined,
  keepAdding: false,
  zoom: 1,
  drafting: false,
  selectedIds: [],
  editing: null,
  clipboard: null,
};
const initial = state;
const listeners = new Set<() => void>();

export function setMarkupState(patch: Partial<MarkupState>) {
  if (Object.entries(patch).every(([key, value]) => state[key as keyof MarkupState] === value))
    return;
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

const NONE: readonly string[] = [];
export function selectMarkups(ids: readonly string[]) {
  if (ids.length !== state.selectedIds.length || ids.some((id, at) => id !== state.selectedIds[at]))
    setMarkupState({ selectedIds: ids.length ? ids : NONE });
}

export const getMarkupState = () => state;

/** For tests: back to how the app starts, keeping a loaded layer. */
export const resetMarkupState = () => setMarkupState({ ...initial, layer: state.layer });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useMarkupState<T>(select: (state: MarkupState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}
