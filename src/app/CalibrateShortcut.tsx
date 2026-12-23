import {
  isBlockingOverlayOpen,
  preventShortcutDefault,
  useShortcutHandlers,
} from "../utils/shortcuts/dispatcher";
import { useWorkspaceDrawerPresentation } from "./WorkspaceDrawerContext";

interface CalibrateShortcutProps {
  /** A scale workflow is running. */
  disabled: boolean;
  onAddScale: (mode: "uniform") => void;
  /** Checks the active scale; null when the page has none. */
  onCheckScale: (() => void) | null;
}

/**
 * Renders nothing. The Calibrate key starts a Uniform scale and the Check scale key checks the
 * active one, with the guards of their buttons. It lives here, not in the Scales panel, because inactive panels skip re-rendering and
 * would keep a stale page and workflow state.
 */
export function CalibrateShortcut({ disabled, onAddScale, onCheckScale }: CalibrateShortcutProps) {
  const workspace = useWorkspaceDrawerPresentation();
  useShortcutHandlers((action, event) => {
    const start =
      action === "tool.calibrate"
        ? () => onAddScale("uniform")
        : action === "scale.check"
          ? onCheckScale
          : null;
    if (!start || disabled || !workspace.precisionActionAvailable || isBlockingOverlayOpen()) {
      return false;
    }
    if (!workspace.requestPrecisionAuthoring(start)) return false;
    preventShortcutDefault(event);
    return true;
  });
  return null;
}
