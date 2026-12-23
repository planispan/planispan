import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useAppState } from "../../app/state";
import { useSessionState } from "../../app/sessionState";
import { useWorkspaceState } from "../../app/workspaceState";
import type {
  LogicalPageBounds,
  Markup,
  PageState,
  Point,
  ViewTransform,
  PdfMetadata,
} from "../../types/domain";
import { getAppPreferences } from "../../utils/appPreferences";
import { flushOnExit } from "../../utils/exitFlush";
import {
  clampPointToPage,
  isPointInPage,
  pageToScreen,
  screenToPage,
} from "../../utils/coordinates";
import { constrainOrthogonal } from "../../utils/geometry";
import {
  autoMarkupSize,
  isValidMarkup,
  MARKUP_LABELS,
  MARKUP_LINE_HEIGHT,
  markupBox,
  markupLines,
  markupPadding,
  MAX_MARKUP_TEXT_LENGTH,
  moveCalloutBox,
  moveMarkups,
  stepMarkupSize,
} from "../../utils/markups";
import { shouldIgnoreViewerKeyboardShortcut } from "../../utils/keyboard";
import { getShortcutLabel } from "../../utils/shortcuts/store";
import { isBlockingOverlayOpen, useShortcutHandlers } from "../../utils/shortcuts/dispatcher";
import { useCanvasVisualRoles } from "../viewer/canvasVisualRoles";
import type { ViewerContextMenuItem } from "../viewer/ViewerContextMenu";
import { openViewerContextMenu } from "../viewer/viewerContextMenuStore";
import {
  findMarkupHandle,
  hitMarkup,
  markupFontFamily,
  markupHandles,
  measureMarkupText,
  reshapeMarkup,
} from "./markupHit";
import { MarkupShape } from "./MarkupShape";
import {
  getMarkupState,
  markupWriting,
  selectMarkups,
  setMarkupState,
  useMarkupState,
} from "./markupStore";
import styles from "./MarkupOverlay.module.css";

const HIT_SCREEN_PX = 8;
const HANDLE_SCREEN_PX = 5;
const HANDLE_REACH_SCREEN_PX = 10;
/** Between a markup and the frame that shows it is selected. */
const FRAME_SCREEN_PX = 4;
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
  /** What the canvas would answer a press at this screen point with, or null for the bare plan. */
  measurementAt: (point: Point) => MeasurementUnderPoint | null;
}

export interface MeasurementUnderPoint {
  /** Page area of the shape; a line, a label or an item of a count has none. */
  area: number;
  /** A handle of the selected measurement. */
  handle: boolean;
}

/** What a press took: some markups by their body, or one of them by a handle. */
interface Grip {
  pageNumber: number;
  markups: readonly Markup[];
  from: Point;
  handle?: number;
  /** The box of a callout moves without its tip. */
  box?: true;
}

/** Markups being moved or reshaped, how they were, and their page; saved once, on release. */
interface Move {
  pageNumber: number;
  bases: readonly Markup[];
  markups: readonly Markup[];
}

const samePlace = (first: Markup, second: Markup) =>
  first.size === second.size &&
  first.points.every(
    (point, index) => point.x === second.points[index]!.x && point.y === second.points[index]!.y,
  );

const highlightArea = ({ points: [first, second] }: Markup) =>
  Math.abs((second!.x - first!.x) * (second!.y - first!.y));

/** The bar of the markups and what it opens. */
const isMarkupControl = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(
    '[data-drawing-tool="markup"], [data-context-kind="selection"], [data-focus-portal]',
  ) !== null;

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
  const { session, setMarkups, removeMarkups, arrangeMarkups } = useSessionState();
  const { setError } = useAppState();
  const {
    activeTool,
    orthogonal,
    selectedMeasurementIds,
    chooseTool,
    clearSelection,
    clearMeasurementClipboard,
  } = useWorkspaceState();
  const kind = useMarkupState((state) => state.kind);
  const editing = useMarkupState((state) => state.editing);
  const selectedIds = useMarkupState((state) => state.selectedIds);
  const roles = useCanvasVisualRoles();
  const rootRef = useRef<SVGSVGElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  /** Whether a text was being written when the press started; the viewer takes its focus first. */
  const pressEndsTextRef = useRef(false);
  /** Whether the last press was on the markup bar, whose controls change the text being written. */
  const pressOnControlsRef = useRef(false);
  /** Where the text being written belongs. */
  const writingRef = useRef<{ pageNumber: number; pdf: PdfMetadata } | null>(null);
  /** Ends the drag in progress, keeping what it did or not. */
  const endDragRef = useRef<((keep: boolean) => void) | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  /** The view now: a wheel zoom can change it in the middle of a drag. */
  const transformRef = useRef(transform);
  /** A two-point markup with its first point placed. */
  const [draft, setDraft] = useState<Markup | null>(null);
  /** The stamp that a click would place, under the pointer. */
  const [ghost, setGhost] = useState<Markup | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const pageShown = page.pageNumber === pageNumber;
  const markups = page.markups ?? NO_MARKUPS;
  const drawing = activeTool === "markup";
  const enabled = interactive && pageShown && (drawing || activeTool === "select");
  const selection = enabled ? markups.filter((markup) => selectedIds.includes(markup.id)) : [];
  const selected = selection.length === 1 ? selection[0] : undefined;
  /** How a markup is seen now; deleting or undoing it during a move leaves nothing to show. */
  const shown = (markup: Markup) => {
    const at = move ? move.bases.findIndex((base) => base.id === markup.id) : -1;
    if (at < 0 || !samePlace(move!.bases[at]!, markup)) return markup;
    return { ...markup, points: move!.markups[at]!.points, size: move!.markups[at]!.size };
  };
  const { zoom } = transform;
  useLayoutEffect(() => {
    transformRef.current = transform;
  });

  function select(chosen: readonly Markup[]) {
    selectMarkups(chosen.map((markup) => markup.id));
    if (chosen.length === 0) return;
    clearSelection();
    if (chosen.length > 1) {
      setAnnouncement(`${chosen.length} markups selected.`);
      return;
    }
    const markup = chosen[0]!;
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

  const save = (changed: readonly Markup[]) =>
    setMarkups({ pageNumber: page.pageNumber, markups: changed });

  /** Adds a finished markup and leaves it selected. */
  function place(markup: Markup) {
    setDraft(null);
    if (isValidMarkup(markup) && save([markup])) finish(markup);
  }

  /** Selects a new markup, back in Select unless more are coming. */
  function finish(markup: Markup) {
    // Select shows no markups while they are hidden, so the new one would vanish.
    if (drawing && session?.settings.showMeasurements && !getMarkupState().keepAdding)
      chooseTool("select");
    select([markup]);
  }

  function newMarkup(points: Point[]): Markup {
    const { colors, sizes, stamp, ends, background } = getMarkupState();
    const size = sizes[kind] ?? autoMarkupSize(kind, zoom);
    return {
      id: crypto.randomUUID(),
      type: kind,
      // The first line of a text is written where the click was, not under it.
      points:
        kind === "text"
          ? points.map(({ x, y }) =>
              clampPointToPage({ x, y: y - (size * MARKUP_LINE_HEIGHT) / 2 }, bounds),
            )
          : points,
      color: colors[kind],
      size,
      ...(kind === "text" || kind === "callout" ? { text: "" } : {}),
      ...(kind === "stamp" ? { stamp } : {}),
      ...(kind === "arrow" && ends ? { ends } : {}),
      ...(kind === "text" && background ? { background } : {}),
    };
  }

  /** Continues with a markup whose points are all placed. */
  function complete(markup: Markup) {
    setDraft(null);
    if (isWritten(markup)) setMarkupState({ editing: markup, selectedIds: [] });
    else place(markup);
  }

  /** Ends the writing and keeps the text on the page it was written on. */
  function saveText(): { markup: Markup; isNew: boolean } | null {
    const written = getMarkupState().editing;
    if (!written) return null;
    setMarkupState({ editing: null });
    const { pageNumber: writtenOn, pdf } = writingRef.current ?? {
      pageNumber: page.pageNumber,
      pdf: session?.pdf,
    };
    // Another project may be open by now, with a page of the same number.
    if (!session || session.pdf !== pdf) return null;
    const markup = { ...written, text: written.text!.replace(/\s+$/, "") };
    const isNew = !session.pages[writtenOn]?.markups?.some((item) => item.id === markup.id);
    if (!markup.text) {
      if (!isNew) removeMarkups(writtenOn, [markup.id]);
      return null;
    }
    return setMarkups({ pageNumber: writtenOn, markups: [markup] }) ? { markup, isNew } : null;
  }

  function confirmText() {
    const saved = saveText();
    if (saved?.isNew) finish(saved.markup);
    else if (saved) select([saved.markup]);
  }

  /** The second point of a draft or a handle, on one axis with the first when Ortho or Shift ask. */
  function reach(markup: Markup, index: number, point: Point, shift: boolean): Point {
    if (markup.type !== "arrow" || !(orthogonal || shift)) return point;
    return constrainOrthogonal(markup.points[1 - index]!, point);
  }

  /** Every markup at a point, from the top one. */
  const markupsAt = (point: Point) =>
    [...markups].reverse().filter((markup) => hitMarkup(markup, point, HIT_SCREEN_PX / zoom));

  /** What a press takes, or null when it belongs to the canvas or starts a new markup. */
  function findGrip(point: Point): Grip | null {
    const tolerance = HIT_SCREEN_PX / zoom;
    const grip = { pageNumber: page.pageNumber, from: point };
    if (selected) {
      const reach = HANDLE_REACH_SCREEN_PX / zoom;
      const handle = findMarkupHandle(selected, point, reach, FRAME_SCREEN_PX / zoom);
      if (handle !== null) return { ...grip, markups: [selected], handle };
    }
    const under = measurementAt(pageToScreen(point, transform));
    if (under?.handle && !drawing) return null;
    // The selected ones first, so what is over them does not get in the way of moving them.
    for (const markup of [...selection, ...[...markups].reverse()]) {
      const isSelected = selection.includes(markup);
      // A new markup can start beside another, but a press right on a text or a stamp takes it.
      const hit = hitMarkup(markup, point, drawing && !isSelected ? 0 : tolerance);
      if (!hit) continue;
      if (
        drawing &&
        !isSelected &&
        (hit !== "body" || markup.type === "arrow" || !(kind === "text" || kind === "stamp"))
      )
        continue;
      // Of a highlight and a measurement, the smaller one: the other can be taken elsewhere.
      if (hit === "inside" && under && under.area < highlightArea(markup)) continue;
      return isSelected && selection.length > 1
        ? { ...grip, markups: selection }
        : {
            ...grip,
            markups: [markup],
            ...(markup.type === "callout" && hit === "body" ? { box: true } : {}),
          };
    }
    return null;
  }

  function follow(grip: Grip, point: Point, shift: boolean): readonly Markup[] {
    const delta = { x: point.x - grip.from.x, y: point.y - grip.from.y };
    const markup = grip.markups[0]!;
    if (grip.handle !== undefined) {
      const handle = markupHandles(markup)[grip.handle]!;
      if (handle.scales) return [reshapeMarkup(markup, grip.handle, grip.from, point)];
      // By as much as the pointer, which rarely takes a handle right by its center.
      const moved = clampPointToPage(
        { x: handle.at.x + delta.x, y: handle.at.y + delta.y },
        bounds,
      );
      return [
        reshapeMarkup(markup, grip.handle, grip.from, reach(markup, grip.handle, moved, shift)),
      ];
    }
    if (shift) delta[Math.abs(delta.x) < Math.abs(delta.y) ? "x" : "y"] = 0;
    return grip.box
      ? [moveCalloutBox(markup, delta, bounds)]
      : moveMarkups(grip.markups, delta, bounds);
  }

  /** Saves a move over what the markups are now: their color or text may have changed meanwhile. */
  const saveMove = useEffectEvent(({ pageNumber: movedPage, bases, markups: moved }: Move) => {
    const current = session?.pages[movedPage]?.markups ?? NO_MARKUPS;
    const changed = bases.flatMap((base, index) => {
      const markup = current.find((item) => item.id === base.id);
      const { points, size } = moved[index]!;
      return markup && samePlace(markup, base) ? [{ ...markup, points, size }] : [];
    });
    const valid = changed.filter(isValidMarkup);
    if (valid.length) setMarkups({ pageNumber: movedPage, markups: valid });
  });

  const pageAt = (event: MouseEvent, host: HTMLElement) => {
    const origin = host.getBoundingClientRect();
    const screen = { x: event.clientX - origin.left, y: event.clientY - origin.top };
    return screenToPage(screen, transformRef.current);
  };

  /** Whether an event is on the page and not on something written or drawn over it. */
  const isOnPlan = ({ target }: Event) =>
    !(
      target instanceof Element && target.closest("[data-markup-editor], [data-keyboard-controls]")
    );

  const onPointerDown = useEffectEvent((event: PointerEvent, host: HTMLElement): boolean => {
    if (!isOnPlan(event)) return false;
    const start = pageAt(event, host);
    setGhost(null);
    const endsText = pressEndsTextRef.current;
    if (endsText) confirmText();
    let grip = draft ? null : findGrip(start);
    // The press that leaves a text confirms it and, on the bare plan, nothing else.
    if (endsText && !grip) return true;
    if (event.altKey && !drawing && !endsText && grip?.handle === undefined) {
      // Alt goes through what is stacked at a point: the next markup under the selected one, and
      // after the last one the measurement.
      const stack = markupsAt(start);
      const next = stack[stack.findIndex((markup) => selectedIds.includes(markup.id)) + 1];
      const under = next ?? (measurementAt(pageToScreen(start, transform)) ? null : stack[0]);
      grip = under ? { pageNumber: page.pageNumber, markups: [under], from: start } : null;
    }
    const pressedGrip = grip;
    if (!grip && !drawing) {
      if (!event.shiftKey) selectMarkups([]);
      return false;
    }
    if (!grip && !isPointInPage(start, bounds)) return true;

    let current: Markup | null = null;
    let moved = grip?.markups ?? NO_MARKUPS;
    let fresh = false;
    /** What a press without a drag leaves selected. */
    let clicked: readonly Markup[] | null = null;
    if (grip && pressedGrip) {
      const pressed = markupsAt(start).find((markup) => pressedGrip.markups.includes(markup));
      const wasSelected = pressedGrip.markups.every((markup) => selection.includes(markup));
      if (event.shiftKey && grip.handle === undefined && pressed) {
        if (wasSelected) clicked = selection.filter((markup) => markup !== pressed);
        else {
          grip = { ...grip, markups: [...selection, pressed], box: undefined };
          moved = grip.markups;
        }
      } else if (grip.markups.length > 1 && pressed) clicked = [pressed];
      if (!wasSelected) select(grip.markups);
    } else if (draft) {
      current = { ...draft, points: [draft.points[0]!, reach(draft, 1, start, event.shiftKey)] };
    } else {
      selectMarkups([]);
      if (kind === "text" || kind === "stamp") {
        complete(newMarkup([start]));
        return true;
      }
      current = newMarkup([start, start]);
      setDraft(current);
      fresh = true;
    }

    const taken = grip;
    let dragged = false;
    const isOther = (at: PointerEvent) => at.pointerId !== event.pointerId;
    const end = (keep: boolean) => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("blur", onBlur);
      endDragRef.current = null;
      if (taken) {
        if (keep && dragged)
          saveMove({ pageNumber: taken.pageNumber, bases: taken.markups, markups: moved });
        else if (keep && clicked) select(clicked);
        setMove(null);
      } else if (!keep) setDraft(null);
      else if (dragged || !fresh) complete(current!);
    };
    // What the user has seen move stays there, however the press ends.
    const onBlur = () => end(true);
    const onCancel = (at: PointerEvent) => {
      // A finger is taken away when the browser or a second finger claims the gesture.
      if (!isOther(at)) end(at.pointerType !== "touch");
    };
    const onMove = (at: PointerEvent) => {
      if (isOther(at)) return;
      // The button came up where the page could not see it.
      if (at.buttons === 0) end(true);
      else track(at);
    };
    const track = (at: PointerEvent) => {
      dragged ||=
        Math.hypot(at.clientX - event.clientX, at.clientY - event.clientY) >= DRAG_SCREEN_PX;
      if (!dragged) return;
      const point = pageAt(at, host);
      if (taken) {
        moved = follow(taken, point, at.shiftKey);
        setMove({ pageNumber: taken.pageNumber, bases: taken.markups, markups: moved });
      } else {
        const second = reach(current!, 1, clampPointToPage(point, bounds), at.shiftKey);
        current = { ...current!, points: [current!.points[0]!, second] };
        setDraft(current);
      }
    };
    const onUp = (at: PointerEvent) => {
      if (isOther(at)) return;
      // The last stretch may come without a move of its own.
      track(at);
      end(true);
    };
    endDragRef.current = end;
    // On the way down: a control that keeps the release for itself must not leave the drag open.
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("blur", onBlur);
    return true;
  });

  const onPointerMove = useEffectEvent((event: PointerEvent, host: HTMLElement) => {
    if (endDragRef.current) return;
    const point = pageAt(event, host);
    if (draft) {
      const end = reach(draft, 1, clampPointToPage(point, bounds), event.shiftKey);
      setDraft({ ...draft, points: [draft.points[0]!, end] });
      return;
    }
    const grip = event.buttons === 0 && isOnPlan(event) ? findGrip(point) : null;
    const cursor = grip
      ? grip.handle === undefined
        ? "move"
        : markupHandles(grip.markups[0]!)[grip.handle]!.cursor
      : drawing && kind === "text"
        ? "text"
        : null;
    if (cursor) host.setAttribute("data-markup-hover", cursor);
    else host.removeAttribute("data-markup-hover");
    const places = drawing && kind === "stamp" && event.buttons === 0 && !grip && isOnPlan(event);
    if (places && isPointInPage(point, bounds)) setGhost(newMarkup([point]));
    else if (ghost) setGhost(null);
  });

  function removeSelection() {
    removeMarkups(
      page.pageNumber,
      selection.map((markup) => markup.id),
    );
    selectMarkups([]);
    setAnnouncement(selection.length === 1 ? "Markup deleted." : "Markups deleted.");
  }

  /** Adds copies a little apart from their originals, selected. */
  function addCopies(sources: readonly Markup[], apart: boolean): readonly Markup[] {
    const xs = sources.flatMap(({ points }) => points.map(({ x }) => x));
    const ys = sources.flatMap(({ points }) => points.map(({ y }) => y));
    if (
      Math.max(...xs) - Math.min(...xs) > bounds.width ||
      Math.max(...ys) - Math.min(...ys) > bounds.height
    ) {
      setError("The copied markups are larger than this page.", { brief: true });
      return sources;
    }
    const offset = apart ? DUPLICATE_OFFSET_SCREEN_PX / zoom : 0;
    const copies = moveMarkups(sources, { x: offset, y: offset }, bounds).map((copy) => ({
      ...copy,
      id: crypto.randomUUID(),
    }));
    if (save(copies)) select(copies);
    return copies;
  }

  /** What is copied last is what "Paste" pastes. */
  function copy(copied: readonly Markup[]) {
    clearMeasurementClipboard();
    setMarkupState({ clipboard: { pageNumber: page.pageNumber, markups: copied } });
  }

  function copySelection() {
    copy(selection);
    setAnnouncement(selection.length === 1 ? "Markup copied." : "Markups copied.");
  }

  function resizeSelection(direction: 1 | -1) {
    save(
      selection.map((markup) =>
        markup.type === "highlight"
          ? markup
          : { ...markup, size: stepMarkupSize(markup.type, markup.size, direction) },
      ),
    );
  }

  const onContextMenu = useEffectEvent((event: MouseEvent, host: HTMLElement): boolean => {
    if (!isOnPlan(event) || !getAppPreferences().viewerContextMenu || isBlockingOverlayOpen())
      return false;
    if (draft) {
      setDraft(null);
      return true;
    }
    const start = pageAt(event, host);
    const stack = markupsAt(start);
    const grip = findGrip(start);
    if (!grip || stack.length === 0) return false;
    if (!grip.markups.every((markup) => selection.includes(markup))) select(grip.markups);
    const chosen = grip.markups;
    const only = chosen.length === 1 ? chosen[0]! : null;
    const below = only ? stack[stack.indexOf(only) + 1] : undefined;
    const ids = chosen.map((markup) => markup.id);
    const run = (action: () => void) => () => {
      selectMarkups(ids);
      action();
    };
    const items: ViewerContextMenuItem[] = [
      ...(only && isWritten(only)
        ? [
            {
              id: "edit-text",
              label: "Edit text",
              shortcut: "Enter",
              onSelect: () => setMarkupState({ editing: only }),
            },
          ]
        : []),
      {
        id: "duplicate",
        label: "Duplicate",
        shortcut: getShortcutLabel("edit.duplicate"),
        restoreFocus: true,
        onSelect: () => addCopies(chosen, true),
      },
      {
        id: "copy",
        label: "Copy",
        shortcut: getShortcutLabel("edit.copy"),
        restoreFocus: true,
        onSelect: run(() => copy(chosen)),
      },
      {
        id: "front",
        label: "Bring to front",
        shortcut: getShortcutLabel("markup.bringToFront"),
        dividerBefore: true,
        restoreFocus: true,
        onSelect: () => arrangeMarkups(page.pageNumber, ids, "front"),
      },
      {
        id: "back",
        label: "Send to back",
        shortcut: getShortcutLabel("markup.sendToBack"),
        restoreFocus: true,
        onSelect: () => arrangeMarkups(page.pageNumber, ids, "back"),
      },
      ...(below
        ? [
            {
              id: "below",
              label: `Select the ${MARKUP_LABELS[below.type].toLowerCase()} below`,
              restoreFocus: true,
              onSelect: () => select([below]),
            },
          ]
        : []),
      {
        id: "delete",
        label: "Delete",
        shortcut: getShortcutLabel("edit.delete"),
        tone: "danger",
        dividerBefore: true,
        restoreFocus: true,
        onSelect: () => {
          removeMarkups(page.pageNumber, ids);
          selectMarkups([]);
        },
      },
    ];
    openViewerContextMenu({ kind: "items", clientX: event.clientX, clientY: event.clientY, items });
    return true;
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
    const notePress = (event: PointerEvent) => {
      pressEndsTextRef.current = getMarkupState().editing !== null;
      pressOnControlsRef.current = isMarkupControl(event.target);
    };
    const down = (event: PointerEvent) => {
      swallowClick = false;
      if (endDragRef.current) {
        // A second finger zooms or pans, and the first one was not moving a markup.
        if (event.pointerType === "touch") endDragRef.current(false);
        return;
      }
      if (event.button !== 0 || !event.isPrimary) return;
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
    const menu = (event: MouseEvent) => {
      if (!onContextMenu(event, host)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const leave = () => {
      host.removeAttribute("data-markup-hover");
      setGhost(null);
    };
    window.addEventListener("pointerdown", notePress, true);
    host.addEventListener("pointerdown", down, true);
    host.addEventListener("click", click, true);
    host.addEventListener("dblclick", doubleClick, true);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("contextmenu", menu, true);
    return () => {
      window.removeEventListener("pointerdown", notePress, true);
      host.removeEventListener("pointerdown", down, true);
      host.removeEventListener("click", click, true);
      host.removeEventListener("dblclick", doubleClick, true);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("contextmenu", menu, true);
      leave();
      endDragRef.current?.(true);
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
    setGhost(null);
  }
  const keepText = useEffectEvent(saveText);
  useEffect(
    () => () => {
      keepText();
      setMarkupState({ editing: null, selectedIds: [] });
    },
    [page.pageNumber],
  );
  // Another tool or kind ends the writing too, and stays chosen.
  useEffect(() => () => void keepText(), [drawing, kind]);
  useEffect(() => {
    if (selectedMeasurementIds.length > 0) selectMarkups([]);
  }, [selectedMeasurementIds]);
  const drafting = draft !== null;
  useEffect(() => setMarkupState({ drafting }), [drafting]);
  useEffect(() => {
    setMarkupState({ enabled });
    return () => setMarkupState({ enabled: false });
  }, [enabled]);
  useEffect(() => {
    // Only the zooms that change an automatic size: the bar need not follow every wheel step.
    const sizes = (at: number) => [autoMarkupSize("text", at), autoMarkupSize("arrow", at)].join();
    if (sizes(zoom) !== sizes(getMarkupState().zoom)) setMarkupState({ zoom });
  }, [zoom]);

  // The arrows move on every repeat but save once, when the key comes up: one step to undo.
  const saveNudge = useEffectEvent(() => {
    if (!move || endDragRef.current) return;
    saveMove(move);
    setMove(null);
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent): boolean => {
    if (event.key === "Escape") {
      if (endDragRef.current) endDragRef.current(false);
      else if (editing) confirmText();
      else if (draft) setDraft(null);
      else if (selection.length) selectMarkups([]);
      else return false;
      return true;
    }
    if (event.key === "[" || event.key === "]") {
      if (markups.length === 0 || !(selection.length || drawing)) return false;
      saveNudge();
      const at = selection[0] ? markups.indexOf(selection[0]) : event.key === "]" ? -1 : 0;
      const step = event.key === "]" ? 1 : -1;
      select([markups[(at + step + markups.length) % markups.length]!]);
      return true;
    }
    if (event.key === "Enter") {
      if (selection.length) {
        if (!selected || !isWritten(selected)) return false;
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
    if (!selection.length || endDragRef.current || !event.key.startsWith("Arrow")) return false;
    const step = (event.shiftKey ? 20 : 2) / zoom;
    const delta = { x: 0, y: 0 };
    if (event.key === "ArrowLeft") delta.x = -step;
    else if (event.key === "ArrowRight") delta.x = step;
    else if (event.key === "ArrowUp") delta.y = -step;
    else delta.y = step;
    setMove({
      pageNumber: page.pageNumber,
      bases: selection,
      markups: moveMarkups(selection.map(shown), delta, bounds),
    });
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
      // The key may come up when nothing listens any more.
      saveNudge();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", saveNudge);
    };
  }, [enabled]);

  useShortcutHandlers((action, event) => {
    if (!enabled || isBlockingOverlayOpen()) return false;
    const ids = selection.map((markup) => markup.id);
    if (action === "edit.paste") {
      const { clipboard } = getMarkupState();
      if (!clipboard) return false;
      const copies = addCopies(clipboard.markups, clipboard.pageNumber === page.pageNumber);
      if (copies !== clipboard.markups)
        setMarkupState({ clipboard: { pageNumber: page.pageNumber, markups: copies } });
    } else if (action === "markup.keepAdding" && drawing) {
      setMarkupState({ keepAdding: !getMarkupState().keepAdding });
    } else if (action === "markup.larger" || action === "markup.smaller") {
      const direction = action === "markup.larger" ? 1 : -1;
      // The text being written is not in the session yet, and what is confirmed replaces it.
      if (editing)
        setMarkupState({
          editing: { ...editing, size: stepMarkupSize(editing.type, editing.size, direction) },
        });
      else if (ids.length) resizeSelection(direction);
      else if (drawing && kind !== "highlight") {
        const { sizes } = getMarkupState();
        const size = sizes[kind] ?? autoMarkupSize(kind, zoom);
        setMarkupState({ sizes: { ...sizes, [kind]: stepMarkupSize(kind, size, direction) } });
      } else return false;
    } else if (ids.length === 0 || editing) return false;
    else if (action === "edit.delete") removeSelection();
    else if (action === "edit.duplicate") addCopies(selection, true);
    else if (action === "edit.copy") {
      // Text selected in a panel is copied by the browser.
      if (window.getSelection()?.isCollapsed === false) return false;
      copySelection();
    } else if (action === "edit.rename" && selected && isWritten(selected))
      setMarkupState({ editing: selected });
    else if (action === "markup.bringToFront") arrangeMarkups(page.pageNumber, ids, "front");
    else if (action === "markup.sendToBack") arrangeMarkups(page.pageNumber, ids, "back");
    else return false;
    event.preventDefault();
    return true;
  });

  const editingId = editing?.id;
  const noteWriting = useEffectEvent(() => {
    writingRef.current = session && { pageNumber: page.pageNumber, pdf: session.pdf };
  });
  useLayoutEffect(() => {
    if (!editingId) return;
    noteWriting();
    const editor = editorRef.current;
    editor?.focus({ preventScroll: true });
    editor?.select();
  }, [editingId]);

  const saveBeforeLeaving = useEffectEvent(confirmText);
  useEffect(() => {
    if (!editingId) return;
    const stopFlush = flushOnExit(saveBeforeLeaving);
    markupWriting.confirm = () => saveBeforeLeaving();
    // From the controls of the markup the focus can go on to the rest of the app.
    const focus = (event: FocusEvent) => {
      if (event.target !== editorRef.current && !isMarkupControl(event.target)) saveBeforeLeaving();
    };
    window.addEventListener("focusin", focus);
    return () => {
      stopFlush();
      markupWriting.confirm = null;
      window.removeEventListener("focusin", focus);
    };
  }, [editingId]);

  const margin = FRAME_SCREEN_PX / zoom;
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
                  <MarkupShape markup={shown(markup)} />
                </g>
              );
            })}
          {draft && <MarkupShape markup={draft} />}
          {ghost && !draft && (
            <g className={styles.ghost}>
              <MarkupShape markup={ghost} />
            </g>
          )}
          {pageShown && editing && <MarkupShape markup={editing} hideText />}
          {!editing &&
            selection.map(shown).map((markup) => {
              const box = markupBox(markup, measureMarkupText);
              return (
                <Fragment key={markup.id}>
                  {(markup.type !== "arrow" || selection.length > 1) && (
                    <rect
                      className={styles.selection}
                      strokeWidth={1.5}
                      stroke={roles.measurementSelectedStroke}
                      x={box.x - margin}
                      y={box.y - margin}
                      width={box.width + 2 * margin}
                      height={box.height + 2 * margin}
                    />
                  )}
                  {selection.length === 1 &&
                    markupHandles(markup, margin).map(({ at }, index) => (
                      <circle
                        key={index}
                        className={styles.handle}
                        strokeWidth={1.5}
                        fill={roles.handleFill}
                        stroke={roles.handleStroke}
                        cx={at.x}
                        cy={at.y}
                        r={HANDLE_SCREEN_PX / zoom}
                      />
                    ))}
                </Fragment>
              );
            })}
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
          onBlur={(event) => {
            // It keeps the focus of the page when the user goes to another window.
            if (document.activeElement === editorRef.current) return;
            const toControls = pressOnControlsRef.current || isMarkupControl(event.relatedTarget);
            pressOnControlsRef.current = false;
            if (!toControls) confirmText();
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
