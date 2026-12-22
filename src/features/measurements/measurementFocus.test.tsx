/* @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  setHoveredCutout,
  setHoveredSegment,
  setMeasurementColorPreview,
  setMeasurementFillOpacityPreview,
  useHoveredCutoutIndex,
  useHoveredSegmentIndex,
  useMeasurementColorPreview,
  useMeasurementFillOpacityPreview,
} from "./measurementFocus";

let root: Root;
let container: HTMLDivElement;

function Probe({ id }: { id: string }) {
  const state = {
    cutout: useHoveredCutoutIndex(id),
    segment: useHoveredSegmentIndex(id),
    color: useMeasurementColorPreview(id),
    opacity: useMeasurementFillOpacityPreview(id),
  };
  return <output data-id={id}>{JSON.stringify(state)}</output>;
}

const seen = () =>
  Object.fromEntries(
    Array.from(container.querySelectorAll("output"), (output) => [
      output.dataset.id,
      JSON.parse(output.textContent!),
    ]),
  );

const idle = { cutout: -1, segment: -1, color: null, opacity: null };

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  act(() =>
    root.render(
      <>
        <Probe id="a" />
        <Probe id="b" />
      </>,
    ),
  );
});

afterEach(() => {
  act(() => {
    setHoveredCutout(null);
    setHoveredSegment(null);
    setMeasurementColorPreview(null);
    setMeasurementFillOpacityPreview(null);
    root.unmount();
  });
});

describe("measurement focus", () => {
  it.each([
    ["cutout", setHoveredCutout],
    ["segment", setHoveredSegment],
  ])("moves the hovered %s between rows and measurements", (kind, set) => {
    act(() => set({ measurementId: "a", index: 0 }));
    expect(seen()).toEqual({ a: { ...idle, [kind]: 0 }, b: idle });

    act(() => set({ measurementId: "a", index: 2 }));
    expect(seen().a).toEqual({ ...idle, [kind]: 2 });

    act(() => set({ measurementId: "b", index: 2 }));
    expect(seen()).toEqual({ a: idle, b: { ...idle, [kind]: 2 } });

    act(() => set(null));
    expect(seen().b).toEqual(idle);
  });

  it("updates color and opacity previews independently for their measurement", () => {
    act(() => setMeasurementColorPreview({ measurementId: "a", color: "#111111" }));
    act(() => setMeasurementFillOpacityPreview({ measurementId: "a", fillOpacity: 0.2 }));
    act(() => setMeasurementColorPreview({ measurementId: "a", color: "#222222" }));
    act(() => setMeasurementFillOpacityPreview({ measurementId: "a", fillOpacity: 0.8 }));
    expect(seen()).toEqual({ a: { ...idle, color: "#222222", opacity: 0.8 }, b: idle });

    act(() => setMeasurementColorPreview(null));
    expect(seen().a).toEqual({ ...idle, opacity: 0.8 });
  });
});
