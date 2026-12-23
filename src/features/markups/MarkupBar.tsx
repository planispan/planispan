import type { ReactNode } from "react";
import { useSessionState } from "../../app/sessionState";
import { useWorkspaceState } from "../../app/workspaceState";
import { SelectionSvg, ShortcutButton } from "../../app/ToolbarButtons";
import { ToolbarComposite } from "../../app/ToolbarComposite";
import toolbarStyles from "../../app/ContextToolbar.module.css";
import { CloseIcon, IconButton, PencilIcon, Popover, Select, TrashIcon } from "../../components/ui";
import { ColorPicker } from "../../components/ui/ColorPicker";
import type { MarkupStamp, MarkupType } from "../../types/domain";
import {
  MARKUP_LABELS,
  MARKUP_STAMPS,
  MARKUP_TYPES,
  MAX_MARKUP_SIZE,
  MIN_MARKUP_SIZE,
} from "../../utils/markups";
import { MarkupOverlay } from "./MarkupOverlay";
import { setMarkupState, useMarkupState } from "./markupStore";
import styles from "./MarkupBar.module.css";

setMarkupState({ layer: { Overlay: MarkupOverlay } });

const SIZE_STEP = 1.25;
const MIN_SCREEN_SIZE = 8;
const MAX_SCREEN_SIZE = 96;

const KIND_ICONS: Record<MarkupType, ReactNode> = {
  text: <path d="M4.5 6V4.25h11V6M10 4.25v11.5M7.75 15.75h4.5" />,
  callout: <path d="M7.5 3.5h9v7h-9zM7.5 10.5l-4 6M3.5 13v3.5h3.25" />,
  arrow: <path d="M4 16 16 4M9.5 4H16v6.5" />,
  highlight: <path d="m8 11.5 6.25-7.25 2 1.75-6.25 7.25L7.25 14zM3.5 16.5h13" />,
  stamp: <path d="M8 10.5 7.5 6a2.5 2.5 0 1 1 5 0l-.5 4.5h3.5v3h-11v-3zM4.5 16.5h11" />,
};

const HINTS: Record<MarkupType, string> = {
  text: "Click where the text starts",
  callout: "Click what it points to, then where the text goes",
  arrow: "Click the start, then the tip",
  highlight: "Drag over the area",
  stamp: "Click to place it",
};

const STAMP_OPTIONS = (Object.keys(MARKUP_STAMPS) as MarkupStamp[]).map((value) => ({
  value,
  label: MARKUP_STAMPS[value].charAt(0) + MARKUP_STAMPS[value].slice(1).toLowerCase(),
}));

function SizeIcon({ larger }: { larger: boolean }) {
  return (
    <SelectionSvg>
      <path
        d={larger ? "M3 15.5 7.5 4.5 12 15.5M4.6 11.5h5.8" : "M4 15.5 7.5 7l3.5 8.5M5.2 12.5h4.6"}
      />
      <path d={larger ? "M13.5 8h4M15.5 6v4" : "M13.5 8h4"} />
    </SelectionSvg>
  );
}

/** Controls of the Markup tool and, with Select, of the markup that is selected. */
export function MarkupBar() {
  const { session, setMarkup, removeMarkup } = useSessionState();
  const { activeTool, chooseTool } = useWorkspaceState();
  const { kind, stamp, colors, screenSize, selectedId } = useMarkupState((state) => state);
  const pageNumber = session?.currentPage ?? 0;
  const selected = session?.pages[pageNumber]?.markups?.find((item) => item.id === selectedId);
  const drawing = activeTool === "markup";
  if (!drawing && !selected) return null;

  const type = selected?.type ?? kind;
  const color = selected?.color ?? colors[kind];

  function resize(factor: number) {
    if (selected) {
      const size = Math.min(Math.max(selected.size * factor, MIN_MARKUP_SIZE), MAX_MARKUP_SIZE);
      setMarkup({ pageNumber, markup: { ...selected, size } });
    } else
      setMarkupState({
        screenSize: Math.min(Math.max(screenSize * factor, MIN_SCREEN_SIZE), MAX_SCREEN_SIZE),
      });
  }

  return (
    <ToolbarComposite
      label={drawing ? "Markup drawing controls" : "Selected markup controls"}
      contextKind={drawing ? "drawing" : "selection"}
      drawingTool={drawing ? "markup" : undefined}
    >
      {drawing ? (
        MARKUP_TYPES.map((item) => (
          <IconButton
            key={item}
            className={toolbarStyles.selectionIconButton}
            icon={<SelectionSvg>{KIND_ICONS[item]}</SelectionSvg>}
            aria-label={MARKUP_LABELS[item]}
            tooltip={`${MARKUP_LABELS[item]}. ${HINTS[item]}`}
            tooltipPosition="bottom"
            pressed={kind === item}
            onClick={() => setMarkupState({ kind: item, selectedId: null })}
          />
        ))
      ) : (
        <span className={toolbarStyles.status} role="status">
          {MARKUP_LABELS[type]}
        </span>
      )}
      <span className={toolbarStyles.divider} aria-hidden="true" />
      {type === "stamp" && (
        <Select<MarkupStamp>
          className={styles.stamp}
          label="Stamp"
          value={selected?.stamp ?? stamp}
          options={STAMP_OPTIONS}
          onChange={(value) => {
            setMarkupState({ stamp: value });
            if (selected) setMarkup({ pageNumber, markup: { ...selected, stamp: value } });
          }}
        />
      )}
      <Popover
        role="dialog"
        aria-label="Markup color"
        placement="bottom-start"
        initialFocus="container"
        triggerProps={{ className: styles.colorTrigger, "aria-label": `Color, ${color}` }}
        tooltip="Color"
        tooltipPosition="bottom"
        trigger={
          <span className={styles.swatch} style={{ backgroundColor: color }} aria-hidden="true" />
        }
      >
        <ColorPicker
          label="Markup color"
          value={color}
          previousValue={color}
          onCommit={(hex) => {
            const next = hex.toLowerCase();
            setMarkupState({ colors: { ...colors, [type]: next } });
            if (selected) setMarkup({ pageNumber, markup: { ...selected, color: next } });
          }}
        />
      </Popover>
      {type !== "highlight" && (
        <>
          <IconButton
            className={toolbarStyles.selectionIconButton}
            icon={<SizeIcon larger={false} />}
            aria-label="Smaller"
            tooltip="Smaller"
            tooltipPosition="bottom"
            onClick={() => resize(1 / SIZE_STEP)}
          />
          <IconButton
            className={toolbarStyles.selectionIconButton}
            icon={<SizeIcon larger />}
            aria-label="Larger"
            tooltip="Larger"
            tooltipPosition="bottom"
            onClick={() => resize(SIZE_STEP)}
          />
        </>
      )}
      {selected && (
        <>
          <span className={toolbarStyles.divider} aria-hidden="true" />
          {(type === "text" || type === "callout") && (
            <IconButton
              className={toolbarStyles.selectionIconButton}
              icon={<PencilIcon className={toolbarStyles.selectionIcon} />}
              aria-label="Edit text"
              tooltip="Edit text (Enter)"
              tooltipPosition="bottom"
              onClick={() => setMarkupState({ editing: selected })}
            />
          )}
          <ShortcutButton
            danger
            label="Delete"
            actionId="edit.delete"
            icon={<TrashIcon />}
            onClick={() => {
              removeMarkup(pageNumber, selected.id);
              setMarkupState({ selectedId: null });
            }}
          />
        </>
      )}
      <IconButton
        className={toolbarStyles.selectionIconButton}
        icon={<CloseIcon />}
        aria-label={drawing ? "Exit Markup" : "Clear selection"}
        tooltip={drawing ? "Exit Markup" : "Clear selection"}
        tooltipPosition="bottom"
        onClick={() => {
          setMarkupState({ selectedId: null });
          if (drawing) chooseTool("select");
        }}
      />
    </ToolbarComposite>
  );
}

export default MarkupBar;
