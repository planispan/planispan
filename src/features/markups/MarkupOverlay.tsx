import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useSessionState } from "../../app/sessionState";
import { useWorkspaceState } from "../../app/workspaceState";
import type {
  LogicalPageBounds,
  Markup,
  PageState,
  Point,
  ViewTransform,
} from "../../types/domain";
import { getAppPreferences, returnsToSelectAfterFinishing } from "../../utils/appPreferences";
import {
  clampPointToPage,
  isPointInPage,
  pageToScreen,
  screenToPage,
} from "../../utils/coordinates";
import { constrainOrthogonal } from "../../utils/geometry";
import {
  isValidMarkup,
  MARKUP_LABELS,
  MARKUP_LINE_HEIGHT,
  markupBox,
  markupLines,
  markupPadding,
  MAX_MARKUP_SIZE,
  MAX_MARKUP_TEXT_LENGTH,
  MIN_MARKUP_SIZE,
  moveMarkup,
} from "../../utils/markups";
import { shouldIgnoreViewerKeyboardShortcut } from "../../utils/keyboard";
import { isBlockingOverlayOpen, useShortcutHandlers } from "../../utils/shortcuts/dispatcher";
import { useCanvasVisualRoles } from "../viewer/canvasVisualRoles";
import {
  hitMarkup,
  markupFontFamily,
  markupHandles,
  measureMarkupText,
  reshapeMarkup,
} from "./markupHit";
import { MarkupShape } from "./MarkupShape";
import { getMarkupState, setMarkupState, useMarkupState } from "./markupStore";
import styles from "./MarkupOverlay.module.css";

const HIT_SCREEN_PX = 8;
const HANDLE_SCREEN_PX = 5;
/** A press that moves less than this is a click. */
const DRAG_SCREEN_PX = 4;
const DUPLICATE_OFFSET_SCREEN_PX = 16;
const NO_MARKUPS: readonly Markup[] = [];

export interface MarkupOverlayProps {
  /** The page shown; while the next one renders this is still the previous. */
  pageNumber: number;
  page: PageState;
  bounds: LogicalPageBounds;
  transform: ViewTransform;
  viewport: { width: number; height: number };
  /** False while the viewer is panning or another mode owns the pointer. */
  interactive: boolean;
  /** Whether the canvas would answer a press at this screen point with a measurement or a label. */
  measurementAt: (point: Point) => boolean;
}

/** Where a press started on a markup: its body, or one of its handles. */
type Grip = { markup: Markup; handle: number | null; from: Point };

const isWritten = (markup: Markup) => markup.type === "text" || markup.type === "callout";

/**
 * Draws the markups of the page and everything about them that happens on the plan: placing,
 * selecting, moving, reshaping and writing. The controls are in the MarkupBar.
 */
export function MarkupOverlay({
  pageNumber,
  page,
  bounds,
  transform,
  viewport,
  interactive,
  measurementAt,
}: MarkupOverlayProps) {
  const { session, setMarkup, removeMarkup } = useSessionState();
  const { activeTool, orthogonal, selectedMeasurementIds, chooseTool, clearSelection } =
    useWorkspaceState();
  const kind = useMarkupState((state) => state.kind);
  const editing = useMarkupState((state) => state.editing);
  const selectedId = useMarkupState((state) => state.selectedId);
  const roles = useCanvasVisualRoles();
  const rootRef = useRef<SVGSVGElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  /** Whether a text was being written when the press started; the viewer takes its focus first. */
  const pressEndsTextRef = useRef(false);
  const cancelDragRef = useRef<(() => void) | null>(null);
  /** A markup being moved or reshaped, and how it was; saved once, on release. */
  const [move, setMove] = useState<{ base: Markup; markup: Markup } | null>(null);
  /** The view now: a wheel zoom can change it in the middle of a drag. */
  const transformRef = useRef(transform);
  /** A two-point markup with its first point placed. */
  const [draft, setDraft] = useState<Markup | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const pageShown = page.pageNumber === pageNumber;
  const markups = page.markups ?? NO_MARKUPS;
  const drawing = activeTool === "markup";
  const enabled = interactive && pageShown && (drawing || activeTool === "select");
  const selected = enabled ? markups.find((markup) => markup.id === selectedId) : undefined;
  // Deleting or undoing during the move leaves nothing to save.
  const moving = move && markups.includes(move.base) ? move.markup : null;
  const { zoom } = transform;
  useLayoutEffect(() => {
    transformRef.current = transform;
  });

  function select(markup: Markup | null) {
    setMarkupState({ selectedId: markup?.id ?? null });
    if (!markup) return;
    clearSelection();
    const position = markups.findIndex((item) => item.id === markup.id);
    const text = markup.type === "arrow" || markup.type === "highlight" ? [] : markupLines(markup);
    setAnnouncement(
      [
        `${MARKUP_LABELS[markup.type]} markup`,
        position < 0 ? "" : ` ${position + 1} of ${markups.length}`,
        " selected",
        text.length ? `: ${text.join(" ")}` : ".",
      ].join(""),
    );
  }

  function save(markup: Markup): boolean {
    return setMarkup({ pageNumber: page.pageNumber, markup });
  }

  /** Adds a finished markup and leaves it selected. */
  function place(markup: Markup) {
    setDraft(null);
    if (!isValidMarkup(markup) || !save(markup)) return;
    // Select shows no markups while they are hidden, so the new one would vanish.
    if (
      session?.settings.showMeasurements &&
      returnsToSelectAfterFinishing(getAppPreferences().afterFinishing, "markup")
    )
      chooseTool("select");
    select(markup);
  }

  function newMarkup(points: Point[]): Markup {
    const { colors, screenSize, stamp } = getMarkupState();
    return {
      id: crypto.randomUUID(),
      type: kind,
      points,
      color: colors[kind],
      size: Math.min(Math.max(screenSize / zoom, MIN_MARKUP_SIZE), MAX_MARKUP_SIZE),
      ...(kind === "text" || kind === "callout" ? { text: "" } : {}),
      ...(kind === "stamp" ? { stamp } : {}),
    };
  }

  /** Continues with a markup whose points are all placed. */
  function complete(markup: Markup) {
    setDraft(null);
    if (isWritten(markup)) setMarkupState({ editing: markup, selectedId: null });
    else place(markup);
  }

  function confirmText() {
    const written = getMarkupState().editing;
    if (!written) return;
    setMarkupState({ editing: null });
    const markup = { ...written, text: written.text!.replace(/\s+$/, "") };
    const known = markups.some((item) => item.id === markup.id);
    if (markup.text) {
      if (known) {
        save(markup);
        select(markup);
      } else place(markup);
    } else if (known) removeMarkup(page.pageNumber, markup.id);
  }

  /** The second point of a draft or a handle, on one axis with the first when Ortho or Shift ask. */
  function reach(markup: Markup, index: number, point: Point, shift: boolean): Point {
    if (markup.type !== "arrow" || !(orthogonal || shift)) return point;
    return constrainOrthogonal(markup.points[1 - index]!, point);
  }

  function findGrip(point: Point): Grip | null {
    const tolerance = HIT_SCREEN_PX / zoom;
    if (selected) {
      const handle = markupHandles(selected).findIndex(
        (at) => Math.hypot(at.x - point.x, at.y - point.y) <= tolerance * 1.25,
      );
      if (handle >= 0) return { markup: selected, handle, from: point };
      if (hitMarkup(selected, point, tolerance))
        return { markup: selected, handle: null, from: point };
    }
    // While drawing, a press on another markup starts a new one: they are often close together.
    if (drawing) return null;
    for (const markup of [...markups].reverse()) {
      const hit = hitMarkup(markup, point, tolerance);
      // The measurements inside a highlight, and their labels, stay within reach.
      if (hit === "edge" || (hit && !measurementAt(pageToScreen(point, transform))))
        return { markup, handle: null, from: point };
    }
    return null;
  }

  function follow(grip: Grip, point: Point, shift: boolean): Markup {
    if (grip.handle === null) {
      const delta = { x: point.x - grip.from.x, y: point.y - grip.from.y };
      return moveMarkup(grip.markup, delta, bounds);
    }
    const target = reach(grip.markup, grip.handle, clampPointToPage(point, bounds), shift);
    return reshapeMarkup(grip.markup, grip.handle, target);
  }

  const saveMove = useEffectEvent((base: Markup, markup: Markup) => {
    if (markups.includes(base)) save(markup);
  });

  const onPointerDown = useEffectEvent((event: PointerEvent, host: HTMLElement): boolean => {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("[data-markup-editor], [data-keyboard-controls]")
    )
      return false;
    const pageAt = (at: PointerEvent) => {
      const origin = host.getBoundingClientRect();
      const screen = { x: at.clientX - origin.left, y: at.clientY - origin.top };
      return screenToPage(screen, transformRef.current);
    };
    const start = pageAt(event);
    if (pressEndsTextRef.current) {
      // The press that leaves the text only confirms it.
      confirmText();
      return true;
    }
    const grip = draft ? null : findGrip(start);
    if (!grip && !drawing) {
      if (selectedId) select(null);
      return false;
    }
    if (!grip && !isPointInPage(start, bounds)) return true;

    let current: Markup | null = grip?.markup ?? null;
    let fresh = false;
    if (grip) select(grip.markup);
    else if (draft) {
      current = { ...draft, points: [draft.points[0]!, reach(draft, 1, start, event.shiftKey)] };
    } else {
      select(null);
      if (kind === "text" || kind === "stamp") {
        complete(newMarkup([start]));
        return true;
      }
      current = newMarkup([start, start]);
      setDraft(current);
      fresh = true;
    }

    let dragged = false;
    const isOther = (at: PointerEvent) => at.pointerId !== event.pointerId;
    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", cancel);
      cancelDragRef.current = null;
      setMove(null);
    };
    const cancel = () => {
      finish();
      setDraft(null);
    };
    const onCancel = (at: PointerEvent) => {
      if (!isOther(at)) cancel();
    };
    const onMove = (move: PointerEvent) => {
      if (isOther(move)) return;
      // The button came up where the page could not see it.
      if (move.buttons === 0) return cancel();
      dragged ||=
        Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) >= DRAG_SCREEN_PX;
      if (!dragged) return;
      const point = pageAt(move);
      if (grip) {
        current = follow(grip, point, move.shiftKey);
        setMove({ base: grip.markup, markup: current });
      } else {
        const end = reach(current!, 1, clampPointToPage(point, bounds), move.shiftKey);
        current = { ...current!, points: [current!.points[0]!, end] };
        setDraft(current);
      }
    };
    const onUp = (up: PointerEvent) => {
      if (isOther(up)) return;
      finish();
      if (grip) {
        if (dragged) saveMove(grip.markup, current!);
      } else if (dragged || !fresh) complete(current!);
    };
    cancelDragRef.current = cancel;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", cancel);
    return true;
  });

  const onPointerMove = useEffectEvent((event: PointerEvent, host: HTMLElement) => {
    if (cancelDragRef.current) return;
    const origin = host.getBoundingClientRect();
    const point = screenToPage(
      { x: event.clientX - origin.left, y: event.clientY - origin.top },
      transform,
    );
    if (draft) {
      const end = reach(draft, 1, clampPointToPage(point, bounds), event.shiftKey);
      setDraft({ ...draft, points: [draft.points[0]!, end] });
      return;
    }
    const grip = event.buttons === 0 ? findGrip(point) : null;
    host.toggleAttribute("data-markup-hover", grip !== null);
  });

  const onDoubleClick = useEffectEvent((): boolean => {
    if (!selected || !isWritten(selected)) return false;
    setMarkupState({ editing: selected });
    return true;
  });

  useEffect(() => {
    const host = rootRef.current?.parentElement;
    if (!host || !enabled) return;
    // The click that follows a handled press must not reach the canvas either.
    let swallowClick = false;
    const notePress = () => {
      pressEndsTextRef.current = getMarkupState().editing !== null;
    };
    const down = (event: PointerEvent) => {
      swallowClick = false;
      if (event.button !== 0 || !event.isPrimary || cancelDragRef.current) return;
      if (!onPointerDown(event, host)) return;
      swallowClick = true;
      // Without the default there is no mousedown either, which is what the canvas listens to.
      event.preventDefault();
      event.stopPropagation();
      if (!getMarkupState().editing) host.focus({ preventScroll: true });
    };
    const click = (event: MouseEvent) => {
      if (swallowClick) event.stopPropagation();
    };
    const move = (event: PointerEvent) => onPointerMove(event, host);
    const doubleClick = (event: MouseEvent) => {
      if (swallowClick && onDoubleClick()) event.stopPropagation();
    };
    window.addEventListener("pointerdown", notePress, true);
    host.addEventListener("pointerdown", down, true);
    host.addEventListener("click", click, true);
    host.addEventListener("dblclick", doubleClick, true);
    host.addEventListener("pointermove", move);
    return () => {
      window.removeEventListener("pointerdown", notePress, true);
      host.removeEventListener("pointerdown", down, true);
      host.removeEventListener("click", click, true);
      host.removeEventListener("dblclick", doubleClick, true);
      host.removeEventListener("pointermove", move);
      host.removeAttribute("data-markup-hover");
      cancelDragRef.current?.();
    };
  }, [enabled]);

  // Leaving the tool or changing kind drops a half-drawn markup; leaving the page, the text too.
  const [draftScope, setDraftScope] = useState({ drawing, kind, page: page.pageNumber });
  if (
    draftScope.drawing !== drawing ||
    draftScope.kind !== kind ||
    draftScope.page !== page.pageNumber
  ) {
    setDraftScope({ drawing, kind, page: page.pageNumber });
    setDraft(null);
  }
  useEffect(() => () => setMarkupState({ editing: null, selectedId: null }), [page.pageNumber]);
  useEffect(() => {
    if (selectedMeasurementIds.length > 0) setMarkupState({ selectedId: null });
  }, [selectedMeasurementIds]);

  // The arrows move on every repeat but save once, when the key comes up: one step to undo.
  const saveNudge = useEffectEvent(() => {
    if (!move || cancelDragRef.current) return;
    saveMove(move.base, move.markup);
    setMove(null);
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent): boolean => {
    if (event.key === "Escape") {
      if (cancelDragRef.current) cancelDragRef.current();
      else if (draft) setDraft(null);
      else if (selected) select(null);
      else return false;
      return true;
    }
    if (event.key === "[" || event.key === "]") {
      if (markups.length === 0 || !(selected || drawing)) return false;
      saveNudge();
      const at = selected ? markups.indexOf(selected) : event.key === "]" ? -1 : 0;
      const step = event.key === "]" ? 1 : -1;
      select(markups[(at + step + markups.length) % markups.length]!);
      return true;
    }
    if (event.key === "Enter") {
      if (selected) {
        if (!isWritten(selected)) return false;
        setMarkupState({ editing: selected });
        return true;
      }
      if (!drawing || draft) return false;
      // Without a pointer, a markup starts in the middle of the view; the arrow keys move it.
      const center = clampPointToPage(
        screenToPage({ x: viewport.width / 2, y: viewport.height / 2 }, transform),
        bounds,
      );
      const end = clampPointToPage({ x: center.x + 120 / zoom, y: center.y + 60 / zoom }, bounds);
      complete(newMarkup(kind === "text" || kind === "stamp" ? [center] : [center, end]));
      return true;
    }
    if (!selected || !event.key.startsWith("Arrow")) return false;
    const step = (event.shiftKey ? 20 : 2) / zoom;
    const delta = { x: 0, y: 0 };
    if (event.key === "ArrowLeft") delta.x = -step;
    else if (event.key === "ArrowRight") delta.x = step;
    else if (event.key === "ArrowUp") delta.y = -step;
    else delta.y = step;
    setMove({ base: selected, markup: moveMarkup(moving ?? selected, delta, bounds) });
    return true;
  });
  useEffect(() => {
    if (!enabled) return;
    const down = (event: KeyboardEvent) => {
      const host = rootRef.current?.parentElement;
      if (shouldIgnoreViewerKeyboardShortcut(event) || isBlockingOverlayOpen()) return;
      // Lists and toolbars keep their own keys.
      if (event.target !== document.body && !host?.contains(event.target as Node)) return;
      if (!onKeyDown(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const up = (event: KeyboardEvent) => {
      if (event.key.startsWith("Arrow")) saveNudge();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", saveNudge);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", saveNudge);
    };
  }, [enabled]);

  useShortcutHandlers((action, event) => {
    if (!selected || isBlockingOverlayOpen()) return false;
    if (action === "edit.delete") {
      removeMarkup(page.pageNumber, selected.id);
      select(null);
      setAnnouncement("Markup deleted.");
    } else if (action === "edit.duplicate") {
      const offset = DUPLICATE_OFFSET_SCREEN_PX / zoom;
      const copy = moveMarkup(selected, { x: offset, y: offset }, bounds);
      place({ ...copy, id: crypto.randomUUID() });
    } else return false;
    event.preventDefault();
    return true;
  });

  const editingId = editing?.id;
  useLayoutEffect(() => {
    if (!editingId) return;
    const editor = editorRef.current;
    editor?.focus({ preventScroll: true });
    editor?.select();
  }, [editingId]);

  const saveBeforeLeaving = useEffectEvent(confirmText);
  useEffect(() => {
    if (!editingId) return;
    // Before the app checks for unsaved changes, so it can warn and save them.
    const leave = () => flushSync(saveBeforeLeaving);
    window.addEventListener("beforeunload", leave, true);
    return () => window.removeEventListener("beforeunload", leave, true);
  }, [editingId]);

  const outlined = moving ?? selected;
  const outline = outlined && markupBox(outlined, measureMarkupText);
  const margin = 4 / zoom;
  const editorBox = editing && markupBox(editing, measureMarkupText);
  const padding = editing ? markupPadding(editing) : 0;

  return (
    <>
      <svg
        ref={rootRef}
        className={styles.overlay}
        aria-hidden="true"
        data-markups={markups.length}
      >
        <g transform={`translate(${transform.panX} ${transform.panY}) scale(${zoom})`}>
          {pageShown &&
            markups.map((markup) => {
              if (editing?.id === markup.id) return null;
              return (
                <g key={markup.id} data-markup-id={markup.id}>
                  <MarkupShape markup={moving?.id === markup.id ? moving : markup} />
                </g>
              );
            })}
          {draft && <MarkupShape markup={draft} />}
          {pageShown && editing && <MarkupShape markup={editing} hideText />}
          {outlined && outline && !editing && (
            <>
              {outlined.type !== "arrow" && (
                <rect
                  className={styles.selection}
                  strokeWidth={1.5}
                  stroke={roles.measurementSelectedStroke}
                  x={outline.x - margin}
                  y={outline.y - margin}
                  width={outline.width + 2 * margin}
                  height={outline.height + 2 * margin}
                />
              )}
              {markupHandles(outlined).map((point, index) => (
                <circle
                  key={index}
                  className={styles.handle}
                  strokeWidth={1.5}
                  fill={roles.handleFill}
                  stroke={roles.handleStroke}
                  cx={point.x}
                  cy={point.y}
                  r={HANDLE_SCREEN_PX / zoom}
                />
              ))}
            </>
          )}
        </g>
      </svg>
      {pageShown && editing && editorBox && (
        <textarea
          ref={editorRef}
          className={styles.editor}
          data-markup-editor
          aria-label={`${MARKUP_LABELS[editing.type]} markup. Escape or Command Enter to finish`}
          maxLength={MAX_MARKUP_TEXT_LENGTH}
          rows={markupLines(editing).length}
          spellCheck={false}
          value={editing.text}
          style={{
            left: transform.panX + (editorBox.x + padding) * zoom,
            top: transform.panY + (editorBox.y + padding) * zoom,
            // Room for the caret and the next letter, so the text never scrolls while it grows.
            width: (editorBox.width - 2 * padding + editing.size) * zoom,
            height: (editorBox.height - 2 * padding) * zoom,
            color: editing.color,
            fontFamily: markupFontFamily,
            fontSize: editing.size * zoom,
            lineHeight: MARKUP_LINE_HEIGHT,
          }}
          onChange={(event) =>
            setMarkupState({ editing: { ...editing, text: event.currentTarget.value } })
          }
          onBlur={() => {
            // It keeps the focus of the page when the user goes to another window.
            if (document.activeElement !== editorRef.current) confirmText();
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (
              event.key !== "Escape" &&
              !(event.key === "Enter" && (event.metaKey || event.ctrlKey))
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            confirmText();
            rootRef.current?.parentElement?.focus({ preventScroll: true });
          }}
        />
      )}
      <div className={styles.live} role="status">
        {announcement}
      </div>
    </>
  );
}
