import type { ReactNode } from "react";
import { IconButton } from "../components/ui";
import type { ActionId } from "../utils/shortcuts/bindings";
import { useShortcutAria, useShortcutLabel } from "../utils/shortcuts/store";
import { useWorkspaceState } from "./workspaceState";
import styles from "./ContextToolbar.module.css";

export function SelectionSvg({ children }: { children: ReactNode }) {
  return (
    <svg className={styles.selectionIcon} viewBox="0 0 20 20" aria-hidden="true">
      {children}
    </svg>
  );
}

function SnapIcon() {
  return (
    <SelectionSvg>
      <path d="M4.75 3.25h3.5v7.5a1.75 1.75 0 0 0 3.5 0v-7.5h3.5v7.5a5.25 5.25 0 0 1-10.5 0zM4.75 6.75h3.5M11.75 6.75h3.5" />
    </SelectionSvg>
  );
}

function OrthoIcon() {
  return (
    <SelectionSvg>
      <path d="M10 3.5v4.75M10 11.75v4.75M3.5 10h4.75M11.75 10h4.75M8.25 8.25h3.5v3.5h-3.5z" />
    </SelectionSvg>
  );
}

export function ShortcutButton({
  label,
  icon,
  pressed,
  disabled,
  danger,
  actionId,
  disabledReason,
  onClick,
  onPrepare,
}: {
  label: string;
  icon: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  danger?: boolean;
  actionId: ActionId;
  onClick: () => void;
  onPrepare?: () => void;
}) {
  const shortcut = useShortcutLabel(actionId);
  const keyShortcuts = useShortcutAria(actionId);
  return (
    <IconButton
      className={
        danger
          ? `${styles.selectionIconButton} ${styles.selectionDanger}`
          : styles.selectionIconButton
      }
      tone={danger ? "danger" : undefined}
      icon={icon}
      aria-label={label}
      aria-keyshortcuts={keyShortcuts || undefined}
      tooltip={shortcut ? `${label} (${shortcut})` : label}
      tooltipPosition="bottom"
      pressed={pressed}
      disabled={disabled}
      disabledReason={disabledReason}
      onClick={onClick}
      onPointerEnter={onPrepare}
      onFocus={onPrepare}
    />
  );
}

/** Snap and Ortho toggles for the tools that place or drag points. */
export function PrecisionModeButtons({ ortho = true }: { ortho?: boolean }) {
  const { orthogonal, snap, toggleOrthogonal, toggleSnap } = useWorkspaceState();
  return (
    <>
      <ShortcutButton
        label="Snap"
        icon={<SnapIcon />}
        actionId="mode.snap"
        pressed={snap}
        onClick={toggleSnap}
      />
      {ortho && (
        <ShortcutButton
          label="Ortho"
          icon={<OrthoIcon />}
          actionId="mode.orthogonal"
          pressed={orthogonal}
          onClick={toggleOrthogonal}
        />
      )}
    </>
  );
}
