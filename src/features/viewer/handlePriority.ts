import type { Group } from "konva/lib/Group";
import type { Layer } from "konva/lib/Layer";
import type { Circle } from "konva/lib/shapes/Circle";

/**
 * Lets the handles of a selected measurement take the pointer even where another measurement is
 * drawn over them, as in a corner two rooms share. Only what the pointer finds changes: the
 * drawing order still lets the small areas inside a selected one be chosen. Returns how to stop.
 */
export function preferHandles(layer: Layer, group: Group): () => void {
  const find = layer.getIntersection;
  layer.getIntersection = (position) => {
    const found = find.call(layer, position);
    if (!found || found.getParent() === group || !group.isListening()) return found;
    const at = group.getAbsoluteTransform().copy().invert().point(position);
    // The last one is on top, as it is when nothing covers them.
    for (const node of [...group.getChildren()].reverse()) {
      if (!node.name().endsWith("handle")) continue;
      const handle = node as Circle;
      const reach = handle.radius() + Number(handle.hitStrokeWidth()) / 2;
      if (Math.hypot(handle.x() - at.x, handle.y() - at.y) <= reach) return handle;
    }
    return found;
  };
  return () => {
    layer.getIntersection = find;
  };
}
