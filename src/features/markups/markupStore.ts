import { useSyncExternalStore, type ComponentType } from "react";
import type { Markup, MarkupStamp, MarkupType } from "../../types/domain";
import type { MarkupOverlayProps } from "./MarkupOverlay";

/**
 * What the user is doing with the markups: which one is selected, which text is being written and
 * how the next one will look. The only markup module that ships in the main and viewer chunks; the
 * bar and the overlay load when a page has markups or the tool is chosen.
 */
interface MarkupState {
  kind: MarkupType;
  stamp: MarkupStamp;
  /** The color each kind was last given. */
  colors: Record<MarkupType, string>;
  /** Text height of the next markup in screen pixels; its page size depends on the zoom. */
  screenSize: number;
  selectedId: string | null;
  /** The text or callout being written; it is not in the session until it is confirmed. */
  editing: Markup | null;
  /** What draws the markups, once it has loaded. */
  layer?: { readonly Overlay: ComponentType<MarkupOverlayProps> };
}

const RED = "#d92d20";

let state: MarkupState = {
  kind: "text",
  stamp: "approved",
  colors: { text: RED, callout: RED, arrow: RED, highlight: "#e6b800", stamp: RED },
  screenSize: 16,
  selectedId: null,
  editing: null,
};
const initial = state;
const listeners = new Set<() => void>();

export function setMarkupState(patch: Partial<MarkupState>) {
  if (Object.entries(patch).every(([key, value]) => state[key as keyof MarkupState] === value))
    return;
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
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
