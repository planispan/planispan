// @vitest-environment jsdom

import { Group } from "konva/lib/Group";
import { Layer } from "konva/lib/Layer";
import { Circle } from "konva/lib/shapes/Circle";
import { Line } from "konva/lib/shapes/Line";
import { describe, expect, it } from "vitest";
import { preferHandles } from "./handlePriority";

function setup(found: "cover" | "own" | null) {
  const layer = new Layer();
  // A page zoomed twice and moved.
  const page = new Group({ x: 10, y: 20, scaleX: 2, scaleY: 2 });
  const selected = new Group();
  const line = new Line({ name: "measurement-preview-line", points: [0, 0, 50, 50] });
  const handle = new Circle({
    name: "measurement-preview-handle",
    x: 50,
    y: 50,
    radius: 2,
    hitStrokeWidth: 4,
  });
  selected.add(line, handle);
  const cover = new Line({ points: [50, 50, 90, 90] });
  page.add(selected, new Group().add(cover));
  layer.add(page);
  const original = () => (found === "cover" ? cover : found === "own" ? line : null);
  layer.getIntersection = original;
  return { layer, selected, line, handle, cover, original };
}

describe("preferHandles", () => {
  it("finds the handle under a measurement drawn over it, as far as the handle reaches", () => {
    const { layer, selected, handle, cover } = setup("cover");
    preferHandles(layer, selected);
    expect(layer.getIntersection({ x: 110, y: 120 })).toBe(handle);
    expect(layer.getIntersection({ x: 117, y: 120 })).toBe(handle);
    expect(layer.getIntersection({ x: 120, y: 120 })).toBe(cover);
  });

  it("leaves what belongs to the selected measurement, and the empty plan, alone", () => {
    const own = setup("own");
    preferHandles(own.layer, own.selected);
    expect(own.layer.getIntersection({ x: 110, y: 120 })).toBe(own.line);
    const empty = setup(null);
    preferHandles(empty.layer, empty.selected);
    expect(empty.layer.getIntersection({ x: 110, y: 120 })).toBeNull();
  });

  it("gives the pointer back when the selection ends", () => {
    const { layer, selected, original } = setup("cover");
    preferHandles(layer, selected)();
    expect(layer.getIntersection).toBe(original);
  });
});
