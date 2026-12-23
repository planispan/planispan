// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Point, ViewTransform } from "../../types/domain";

type DragHandler = (event: unknown) => void;
const captured = vi.hoisted(() => ({ group: null as Record<string, unknown> | null }));
vi.mock("react-konva", () => ({
  Group: ({ children, ...props }: { children?: ReactNode }) => {
    captured.group = props;
    return children ?? null;
  },
}));

import { CalibrationReferenceGroup, type ReferenceMoveResolver } from "./CalibrationReferenceGroup";

const points: [Point, Point] = [
  { x: 10, y: 10 },
  { x: 60, y: 10 },
];
const transform: ViewTransform = { zoom: 1, panX: 0, panY: 0 };
const bounds = { width: 200, height: 100, rotation: 0 as const };
const shift: ReferenceMoveResolver = ({ points: [start, end], delta }) => [
  { x: start.x + delta.x, y: start.y + delta.y },
  { x: end.x + delta.x, y: end.y + delta.y },
];

/** The part of a Konva node the drag uses. */
function fakeNode() {
  let at = { x: 0, y: 0 };
  let dragging = false;
  return {
    x: () => at.x,
    y: () => at.y,
    position: (next?: Point) => (next ? void (at = next) : at),
    isDragging: () => dragging,
    stopDrag: vi.fn(() => void (dragging = false)),
    start: () => void (dragging = true),
    pointerTo: (next: Point) => void (at = next),
  };
}

describe("CalibrationReferenceGroup", () => {
  let root: Root;
  const onMove = vi.fn();
  const onCancellation = vi.fn();
  const render = (view = transform, movable = true, editing = false, ends = points) =>
    act(async () =>
      root.render(
        <CalibrationReferenceGroup
          points={ends}
          editing={editing}
          movable={movable}
          listening
          opacity={1}
          transform={view}
          bounds={bounds}
          resolveMove={shift}
          onMove={onMove}
          onDragCancellationChange={onCancellation}
        >
          line
        </CalibrationReferenceGroup>,
      ),
    );
  const fire = (name: string, node: ReturnType<typeof fakeNode>) =>
    act(async () => (captured.group![name] as DragHandler)({ target: node, cancelBubble: false }));

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.createElement("div"));
    onMove.mockReset();
    onCancellation.mockReset();
  });
  afterEach(() => act(async () => root.unmount()));

  it("saves both ends once, on release, and returns the group to its origin", async () => {
    await render();
    const node = fakeNode();
    node.start();
    await fire("onDragStart", node);
    node.pointerTo({ x: 5, y: 7 });
    await fire("onDragMove", node);
    node.pointerTo({ x: 20, y: 30 });
    await fire("onDragMove", node);
    expect(onMove).not.toHaveBeenCalled();
    await fire("onDragEnd", node);
    expect(onMove).toHaveBeenCalledExactlyOnceWith([
      { x: 30, y: 40 },
      { x: 80, y: 40 },
    ]);
    expect(node.position()).toEqual({ x: 0, y: 0 });
    expect(onCancellation).toHaveBeenLastCalledWith(expect.anything(), null);
  });

  it("saves nothing when the reference did not move", async () => {
    await render();
    const node = fakeNode();
    await fire("onDragStart", node);
    await fire("onDragEnd", node);
    expect(onMove).not.toHaveBeenCalled();
  });

  it.each([
    ["the view changes", { ...transform, zoom: 2 }, true],
    ["it can no longer be moved", transform, false],
  ])("cancels the drag when %s", async (_reason, view, movable) => {
    await render();
    const node = fakeNode();
    node.start();
    await fire("onDragStart", node);
    node.pointerTo({ x: 20, y: 30 });
    await fire("onDragMove", node);
    await render(view, movable);
    expect(node.stopDrag).toHaveBeenCalledOnce();
    expect(node.position()).toEqual({ x: 0, y: 0 });
    await fire("onDragEnd", node);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("drops the points of an editor left during the drag", async () => {
    const stretched: [Point, Point] = [points[0], { x: 110, y: 10 }];
    await render(transform, true, true, stretched);
    const node = fakeNode();
    node.start();
    await fire("onDragStart", node);
    node.pointerTo({ x: 0, y: 40 });
    await fire("onDragMove", node);
    await render(transform, true, false, points);
    await fire("onDragEnd", node);
    expect(onMove).not.toHaveBeenCalled();
    expect(node.position()).toEqual({ x: 0, y: 0 });
  });

  it("keeps dragging through a render that changes nothing of the reference", async () => {
    await render();
    const node = fakeNode();
    node.start();
    await fire("onDragStart", node);
    node.pointerTo({ x: 0, y: 40 });
    await fire("onDragMove", node);
    await render(transform, true, false, [{ ...points[0] }, { ...points[1] }]);
    await fire("onDragEnd", node);
    expect(onMove).toHaveBeenCalledOnce();
  });

  it("only drags when it is movable", async () => {
    await render(transform, false);
    expect(captured.group!.draggable).toBe(false);
  });
});
