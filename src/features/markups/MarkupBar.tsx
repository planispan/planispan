import type { ReactNode } from "react";
import { useSessionState } from "../../app/sessionState";
import { useWorkspaceState } from "../../app/workspaceState";
import { SelectionSvg, ShortcutButton } from "../../app/ToolbarButtons";
import { ToolbarComposite } from "../../app/ToolbarComposite";
import toolbarStyles from "../../app/ContextToolbar.module.css";
import {
  CloseIcon,
  CopyIcon,
  IconButton,
  PencilIcon,
  Popover,
  Select,
  TrashIcon,
} from "../../components/ui";
import { ColorPicker } from "../../components/ui/ColorPicker";
import type { ArrowEnds, Markup, MarkupStamp, MarkupType } from "../../types/domain";
import { runShortcutAction } from "../../utils/shortcuts/dispatcher";
import {
  autoMarkupSize,
  MARKUP_LABELS,
  MARKUP_STAMPS,
  MARKUP_TYPES,
  markupSizeChoices,
  markupSizeFromShown,
  shownMarkupSize,
} from "../../utils/markups";
import { MarkupOverlay } from "./MarkupOverlay";
import {
  getMarkupState,
  markupWriting,
  selectMarkups,
  setMarkupState,
  useMarkupState,
} from "./markupStore";
import styles from "./MarkupBar.module.css";

setMarkupState({ layer: { Overlay: MarkupOverlay } });

const KIND_ICONS: Record<MarkupType, ReactNode> = {
  text: <path d="M4.5 6V4.25h11V6M10 4.25v11.5M7.75 15.75h4.5" />,
  callout: <path d="M7.5 3.5h9v7h-9zM7.5 10.5l-4 6M3.5 13v3.5h3.25" />,
  arrow: <path d="M4 16 16 4M9.5 4H16v6.5" />,
  highlight: <path d="m8 11.5 6.25-7.25 2 1.75-6.25 7.25L7.25 14zM3.5 16.5h13" />,
  stamp: <path d="M8 10.5 7.5 6a2.5 2.5 0 1 1 5 0l-.5 4.5h3.5v3h-11v-3zM4.5 16.5h11" />,
};

const HINTS: Record<MarkupType, string> = {
  text: "Click where the text goes",
  callout: "Click what the note points to",
  arrow: "Drag from the tail to the tip",
  highlight: "Drag over the area",
  stamp: "Click to place the stamp",
};
/** Once the first point of a two-point markup is placed. */
const SECOND_POINT_HINTS: Partial<Record<MarkupType, string>> = {
  callout: "Click where the text goes",
  arrow: "Click the tip",
  highlight: "Click the opposite corner",
};

const STAMP_OPTIONS = (Object.keys(MARKUP_STAMPS) as MarkupStamp[]).map((value) => ({
  value,
  label: MARKUP_STAMPS[value].charAt(0) + MARKUP_STAMPS[value].slice(1).toLowerCase(),
}));

const ENDS_OPTIONS: { value: ArrowEnds | "tip"; label: string }[] = [
  { value: "tip", label: "One arrowhead" },
  { value: "both", label: "Two arrowheads" },
  { value: "none", label: "No arrowhead" },
];

/** The value every markup has, or undefined when they differ. */
function shared<T>(markups: readonly Markup[], read: (markup: Markup) => T): T | undefined {
  const value = read(markups[0]!);
  return markups.every((markup) => read(markup) === value) ? value : undefined;
}

const isWritten = ({ type }: Markup) => type === "text" || type === "callout";

/** Controls of the Markup tool and, with Select, of the markups that are selected. */
export function MarkupBar() {
  const { session, setMarkups, removeMarkups } = useSessionState();
  const { activeTool, chooseTool } = useWorkspaceState();
  const { kind, stamp, colors, sizes, ends, background, keepAdding, zoom, drafting, editing } =
    useMarkupState((state) => state);
  const selectedIds = useMarkupState((state) => state.selectedIds);
  const pageNumber = session?.currentPage ?? 0;
  const markups = session?.pages[pageNumber]?.markups ?? [];
  const selection = markups.filter((markup) => selectedIds.includes(markup.id));
  const drawing = activeTool === "markup";
  /** What the controls change; with nothing here, how the next markup will be. */
  const targets = editing ? [editing] : selection;
  if (!drawing && targets.length === 0) return null;

  const type = targets.length ? shared(targets, (markup) => markup.type) : kind;
  const color = targets.length ? shared(targets, (markup) => markup.color) : colors[kind];
  const types = targets.length ? targets.map((markup) => markup.type) : [kind];
  const only = targets.length === 1 ? targets[0]! : null;
  /** Text heights and line widths are different numbers: a mix of both has no size to show. */
  const sizeType = types.every((item) => item === "arrow")
    ? "arrow"
    : types.some((item) => item === "arrow" || item === "highlight")
      ? null
      : types[0]!;

  /** Changes what is being written, or the selected markups as one step to undo. */
  function change(patch: (markup: Markup) => Markup) {
    const { editing: written } = getMarkupState();
    if (written) setMarkupState({ editing: patch(written) });
    else if (selection.length) setMarkups({ pageNumber, markups: selection.map(patch) });
  }

  /** After a choice in the bar, the text that was being written goes on. */
  function backToText() {
    if (!getMarkupState().editing) return;
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("[data-markup-editor]")?.focus({ preventScroll: true }),
    );
  }

  function renderSize(measured: MarkupType) {
    const auto = autoMarkupSize(measured, zoom);
    const size = targets.length
      ? shared(targets, (markup) => markup.size)
      : (sizes[measured] ?? auto);
    const isAuto = targets.length === 0 && sizes[measured] === undefined;
    const label = measured === "arrow" ? "Line width" : "Text size";
    const points = (value: number) => `${value} pt`;
    return (
      <>
        <span className={styles.controlLabel} aria-hidden="true">
          {measured === "arrow" ? "Line" : "Size"}
        </span>
        <Select
          className={toolbarStyles.cutoutShapeSelect}
          label={label}
          value={
            size === undefined ? "mixed" : isAuto ? "auto" : String(shownMarkupSize(measured, size))
          }
          options={[
            ...(size === undefined ? [{ value: "mixed", label: "Mixed", disabled: true }] : []),
            ...(targets.length === 0
              ? [{ value: "auto", label: `Auto, ${points(shownMarkupSize(measured, auto))}` }]
              : []),
            ...markupSizeChoices(measured, size ?? auto, auto).map((value) => ({
              value: String(value),
              label: points(value),
            })),
          ]}
          onChange={(value) => {
            const next = value === "auto" ? undefined : markupSizeFromShown(measured, +value);
            // The next one of each kind is like the last one the user adjusted.
            setMarkupState({
              sizes: { ...sizes, ...Object.fromEntries(types.map((item) => [item, next])) },
            });
            if (next !== undefined) change((markup) => ({ ...markup, size: next }));
            backToText();
          }}
        />
      </>
    );
  }

  return (
    <ToolbarComposite
      label={drawing ? "Markup drawing controls" : "Selected markup controls"}
      contextKind={drawing ? "drawing" : "selection"}
      drawingTool={drawing ? "markup" : undefined}
    >
      {drawing ? (
        MARKUP_TYPES.map((item) => (
          <ShortcutButton
            key={item}
            icon={<SelectionSvg>{KIND_ICONS[item]}</SelectionSvg>}
            label={MARKUP_LABELS[item]}
            actionId={`markup.${item}`}
            pressed={kind === item}
            onClick={() => setMarkupState({ kind: item, selectedIds: [] })}
          />
        ))
      ) : (
        <span className={toolbarStyles.status} role="status">
          {only ? MARKUP_LABELS[only.type] : `${targets.length} markups`}
        </span>
      )}
      <span className={toolbarStyles.divider} aria-hidden="true" />
      {type === "stamp" && (
        <Select<MarkupStamp | "mixed">
          className={toolbarStyles.cutoutShapeSelect}
          label="Stamp"
          value={targets.length ? (shared(targets, (markup) => markup.stamp) ?? "mixed") : stamp}
          options={[
            ...(targets.length && !shared(targets, (markup) => markup.stamp)
              ? [{ value: "mixed" as const, label: "Mixed", disabled: true }]
              : []),
            ...STAMP_OPTIONS,
          ]}
          onChange={(value) => {
            if (value === "mixed") return;
            setMarkupState({ stamp: value });
            change((markup) => ({ ...markup, stamp: value }));
          }}
        />
      )}
      {type === "arrow" && (
        <Select<ArrowEnds | "tip" | "mixed">
          className={toolbarStyles.cutoutShapeSelect}
          label="Arrow ends"
          value={
            targets.length
              ? (shared(targets, (markup) => markup.ends ?? "tip") ?? "mixed")
              : (ends ?? "tip")
          }
          options={[
            ...(targets.length && !shared(targets, (markup) => markup.ends ?? "tip")
              ? [{ value: "mixed" as const, label: "Mixed", disabled: true }]
              : []),
            ...ENDS_OPTIONS,
          ]}
          onChange={(value) => {
            if (value === "mixed") return;
            const next = value === "tip" ? undefined : value;
            setMarkupState({ ends: next });
            change((markup) => ({ ...markup, ends: next }));
          }}
        />
      )}
      {sizeType && renderSize(sizeType)}
      <Popover
        role="dialog"
        aria-label="Markup color"
        placement="bottom-start"
        initialFocus="container"
        triggerProps={{
          className: styles.colorTrigger,
          "aria-label": color ? `Color, ${color}` : "Color, mixed",
        }}
        tooltip="Color"
        tooltipPosition="bottom"
        onOpenChange={(open) => {
          if (!open) backToText();
        }}
        trigger={
          <span
            className={styles.swatch}
            style={color ? { backgroundColor: color } : undefined}
            aria-hidden="true"
          />
        }
      >
        <ColorPicker
          label="Markup color"
          value={color ?? targets[0]!.color}
          previousValue={color ?? targets[0]!.color}
          projectColors={[...new Set(markups.map((markup) => markup.color))]}
          onCommit={(hex) => {
            const next = hex.toLowerCase();
            setMarkupState({
              colors: { ...colors, ...Object.fromEntries(types.map((item) => [item, next])) },
            });
            change((markup) => ({ ...markup, color: next }));
          }}
        />
      </Popover>
      {type === "text" && (
        <IconButton
          className={toolbarStyles.selectionIconButton}
          icon={
            <SelectionSvg>
              <path d="M3.5 4.5h13v11h-13zM7 8V7h6v1M10 7v6M8.75 13h2.5" />
            </SelectionSvg>
          }
          aria-label="White background"
          tooltip="White background"
          tooltipPosition="bottom"
          pressed={
            targets.length ? targets.every((markup) => markup.background) : background !== undefined
          }
          onClick={() => {
            const next = targets.length
              ? !targets.every((markup) => markup.background)
              : !background;
            setMarkupState({ background: next || undefined });
            change((markup) => ({ ...markup, background: next || undefined }));
            backToText();
          }}
        />
      )}
      {selection.length > 0 && !editing && (
        <>
          <span className={toolbarStyles.divider} aria-hidden="true" />
          {only && isWritten(only) && (
            <ShortcutButton
              label="Edit text"
              actionId="edit.rename"
              icon={<PencilIcon className={toolbarStyles.selectionIcon} />}
              onClick={() => setMarkupState({ editing: only })}
            />
          )}
          <ShortcutButton
            label="Duplicate"
            actionId="edit.duplicate"
            icon={<CopyIcon />}
            onClick={() => runShortcutAction("edit.duplicate")}
          />
          <ShortcutButton
            danger
            label="Delete"
            actionId="edit.delete"
            icon={<TrashIcon />}
            onClick={() => {
              removeMarkups(pageNumber, selectedIds);
              selectMarkups([]);
            }}
          />
        </>
      )}
      {drawing && (
        <>
          <span className={toolbarStyles.divider} aria-hidden="true" />
          <ShortcutButton
            label="Keep adding"
            actionId="markup.keepAdding"
            icon={
              <SelectionSvg>
                <path d="M12.5 3.5 16.5 7.5M13.25 4.25 9.5 8 5.5 9l5.5 5.5 1-4 3.75-3.75M8.25 11.75 3.5 16.5" />
              </SelectionSvg>
            }
            pressed={keepAdding}
            onClick={() => setMarkupState({ keepAdding: !keepAdding })}
          />
          {targets.length === 0 && (
            <span className={`${toolbarStyles.modifierHint} ${styles.hint}`} role="status">
              {(drafting && SECOND_POINT_HINTS[kind]) || HINTS[kind]}
            </span>
          )}
        </>
      )}
      <IconButton
        className={toolbarStyles.selectionIconButton}
        icon={<CloseIcon />}
        aria-label={drawing ? "Exit Markup" : "Clear selection"}
        tooltip={drawing ? "Exit Markup" : "Clear selection"}
        tooltipPosition="bottom"
        onClick={() => {
          markupWriting.confirm?.();
          selectMarkups([]);
          if (drawing) chooseTool("select");
        }}
      />
    </ToolbarComposite>
  );
}

export default MarkupBar;
