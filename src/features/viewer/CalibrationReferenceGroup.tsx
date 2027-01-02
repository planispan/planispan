import { useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Group } from "react-konva";
import type { KonvaEventObject } from "konva/lib/Node";
import type { LogicalPageBounds, Point, ViewTransform } from "../../types/domain";
import { shouldCancelWholeMeasurementDrag } from "./measurementDrag";

export interface ReferenceMoveRequest {
  points: readonly [Point, Point];
  delta: Point;
  transform: ViewTransform;
  bounds: LogicalPageBounds;
}

/** Resolves a whole-reference move with the current Snap and Ortho modes. */
export type ReferenceMoveResolver = (request: ReferenceMoveRequest) => [Point, Point];

interface ReferenceMoveDrag {
  owner: object;
  editing: boolean;
  node: { position(point: Point): unknown; isDragging(): boolean; stopDrag(): void };
  points: [Point, Point];
  moved: [Point, Point];
  transform: ViewTransform;
  bounds: LogicalPageBounds;
}

const samePoints = (a: readonly Point[], b: readonly Point[]) =>
  a.every((point, index) => point.x === b[index]?.x && point.y === b[index]?.y);

/**
 * The line, handles and label of one scale reference. Dragging any part but a handle moves the
 * whole reference. The group itself follows the pointer, so nothing renders until the release.
 */
export function CalibrationReferenceGroup({
  points,
  editing,
  movable,
  listening,
  opacity,
  transform,
  bounds,
  resolveMove,
  onMove,
  onDragCancellationChange,
  children,
}: {
  points: [Point, Point];
  /** The reference is in its editor, whose changes are not saved yet. */
  editing: boolean;
  movable: boolean;
  listening: boolean;
  opacity: number;
  transform: ViewTransform;
  bounds: LogicalPageBounds;
  resolveMove?: ReferenceMoveResolver;
  onMove: (points: [Point, Point]) => void;
  onDragCancellationChange: (owner: object, cancel: (() => void) | null) => void;
  children: ReactNode;
}) {
  const dragRef = useRef<ReferenceMoveDrag | null>(null);
  const onDragCancellationChangeRef = useRef(onDragCancellationChange);
  useLayoutEffect(() => {
    onDragCancellationChangeRef.current = onDragCancellationChange;
  }, [onDragCancellationChange]);

  const cancelDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    // Give up ownership first: stopDrag() may fire dragend synchronously.
    dragRef.current = null;
    onDragCancellationChangeRef.current(drag.owner, null);
    if (drag.node.isDragging()) drag.node.stopDrag();
    drag.node.position({ x: 0, y: 0 });
  }, []);

  useLayoutEffect(() => {
    const drag = dragRef.current;
    if (
      drag &&
      // Leaving the editor drops its points: the release would save them as if it had been accepted.
      (drag.editing !== editing ||
        !samePoints(drag.points, points) ||
        shouldCancelWholeMeasurementDrag(drag, movable, transform, bounds))
    )
      cancelDrag();
  }, [bounds, cancelDrag, editing, movable, points, transform]);
  // A layout cleanup runs before Konva removes the group, which would end the drag and save it.
  useLayoutEffect(() => cancelDrag, [cancelDrag]);

  function handleDragStart(event: KonvaEventObject<MouseEvent>) {
    event.cancelBubble = true;
    const drag: ReferenceMoveDrag = {
      owner: {},
      editing,
      node: event.target,
      points,
      moved: points,
      transform,
      bounds,
    };
    dragRef.current = drag;
    onDragCancellationChangeRef.current(drag.owner, cancelDrag);
  }

  function handleDragMove(event: KonvaEventObject<MouseEvent>) {
    event.cancelBubble = true;
    const drag = dragRef.current;
    if (!drag || !resolveMove || drag.node !== event.target) return;
    // Konva places the group from the pointer on every move, whatever position it was given here.
    const delta = { x: event.target.x(), y: event.target.y() };
    drag.moved = resolveMove({ ...drag, delta });
    drag.node.position({
      x: drag.moved[0].x - drag.points[0].x,
      y: drag.moved[0].y - drag.points[0].y,
    });
  }

  function handleDragEnd(event: KonvaEventObject<MouseEvent>) {
    event.cancelBubble = true;
    const drag = dragRef.current;
    if (!drag || drag.node !== event.target) return;
    dragRef.current = null;
    onDragCancellationChangeRef.current(drag.owner, null);
    // Render the new points before the group returns to the origin, so no frame shows the old ones.
    if (drag.moved !== drag.points) flushSync(() => onMove(drag.moved));
    drag.node.position({ x: 0, y: 0 });
  }

  return (
    <Group
      name="calibration-reference"
      listening={listening}
      opacity={opacity}
      draggable={movable}
      onDragStart={handleDragStart}
      onDragMove={handleDragMove}
      onDragEnd={handleDragEnd}
    >
      {children}
    </Group>
  );
}
