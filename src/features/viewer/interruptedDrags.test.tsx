// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Node as KonvaNode } from "konva/lib/Node";
import type { Stage as KonvaStage } from "konva/lib/Stage";
import { Layer, Rect, Stage } from "react-konva";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageState, Point } from "../../types/domain";
import { CalibrationReferenceGroup } from "./CalibrationReferenceGroup";
import { CalibrationReferenceMarkers } from "./CalibrationReferenceMarkers";
import { resolveCanvasVisualRoles } from "./canvasVisualRoles";
import { PdfAnnotationLayer } from "./PdfAnnotationLayer";

const captured = vi.hoisted(() => ({ setMeasurementLabelOffset: vi.fn(() => true) }));
vi.mock("../../app/sessionState", () => ({
  useMeasurementCommands: () => ({
    updateMeasurement: vi.fn(),
    updateMeasurements: vi.fn(),
    setMeasurementLabelOffset: captured.setMeasurementLabelOffset,
  }),
}));

const points: [Point, Point] = [
  { x: 10, y: 10 },
  { x: 60, y: 10 },
];
const transform = { zoom: 1, panX: 0, panY: 0 };
const bounds = { width: 200, height: 100, rotation: 0 as const };

// Real Konva nodes: whether removing a dragged node ends its drag depends on Konva, not on a mock.
describe("a drag interrupted by removing its layer", () => {
  let root: Root;
  let stage: KonvaStage;
  const save = vi.fn();
  const onCancellation = vi.fn();

  const render = (children: ReactNode) =>
    act(async () =>
      root.render(
        <Stage
          width={200}
          height={100}
          ref={(node) => {
            if (node) stage = node;
          }}
        >
          {children}
        </Stage>,
      ),
    );

  async function dragThenRemove(find: () => KonvaNode) {
    const pointer = (type: string, x: number, y: number) =>
      new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
    await act(async () => {
      stage.setPointersPositions(pointer("mousedown", 10, 10));
      find().startDrag();
    });
    expect(find().isDragging()).toBe(true);
    await act(async () => {
      window.dispatchEvent(pointer("mousemove", 40, 50));
    });
    save.mockClear();
    await render(null);
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // jsdom has no canvas: every drawing call is accepted and measures nothing.
    const context: object = new Proxy(
      {},
      { get: () => () => ({ width: 10, data: [0, 0, 0, 0] }), set: () => true },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
    root = createRoot(document.createElement("div"));
    save.mockReset();
    onCancellation.mockReset();
    captured.setMeasurementLabelOffset.mockClear();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
  });

  it("does not move a scale reference", async () => {
    await render(
      <Layer>
        <CalibrationReferenceGroup
          points={points}
          editing={false}
          movable
          listening
          opacity={1}
          transform={transform}
          bounds={bounds}
          resolveMove={({ points: [start, end], delta }) => [
            { x: start.x + delta.x, y: start.y + delta.y },
            { x: end.x + delta.x, y: end.y + delta.y },
          ]}
          onMove={save}
          onDragCancellationChange={onCancellation}
        >
          <Rect width={50} height={10} />
        </CalibrationReferenceGroup>
      </Layer>,
    );
    await dragThenRemove(() => stage.findOne(".calibration-reference")!);
    expect(save).not.toHaveBeenCalled();
    expect(onCancellation).toHaveBeenLastCalledWith(expect.anything(), null);
  });

  it("returns a scale reference handle to where it was", async () => {
    await render(
      <Layer>
        <CalibrationReferenceMarkers
          calibrationId="scale"
          points={points}
          editable
          precisionAuthoringAvailable
          stroke="#000"
          handleFill="#fff"
          interactionTargetScreenPx={24}
          zoom={1}
          transform={transform}
          bounds={bounds}
          onPointsChange={save}
          onDragCancellationChange={onCancellation}
        />
      </Layer>,
    );
    await dragThenRemove(() => stage.findOne("Circle")!);
    expect(save).toHaveBeenCalledExactlyOnceWith(points);
    expect(onCancellation).toHaveBeenLastCalledWith(expect.anything(), null);
  });

  it("does not move a measurement label", async () => {
    const page: PageState = {
      pageNumber: 1,
      calibrations: [
        {
          id: "scale",
          name: "Scale",
          mode: "uniform",
          start: points[0],
          end: points[1],
          referenceDistanceMm: 1000,
        },
      ],
      activeCalibrationId: "scale",
      nextCalibrationNumber: 2,
      measurements: [
        {
          id: "m-1",
          name: "Item",
          type: "line",
          calibrationId: "scale",
          classificationValueIds: [],
          visible: true,
          points: [
            { x: 20, y: 40 },
            { x: 120, y: 40 },
          ],
        },
      ],
      nextMeasurementNumber: {
        line: 2,
        polyline: 1,
        polygon: 1,
        rectangle: 1,
        ellipse: 1,
        cloud: 1,
        count: 1,
      },
    };
    await render(
      <Layer>
        <PdfAnnotationLayer
          page={page}
          bounds={bounds}
          transform={transform}
          activeTool="select"
          spacePan={false}
          isPanning={false}
          selectedMeasurementId="m-1"
          selectedMeasurementIds={["m-1"]}
          activeMeasurementEditId={null}
          calibrationReferenceEdit={null}
          measurementEditingBlocked={false}
          precisionAuthoringAvailable
          visualRoles={resolveCanvasVisualRoles("light")}
          interactionTargetScreenPx={32}
          displayUnit="m"
          areaDisplay="auto"
          measureClouds={false}
          measurementDecimalPlaces={2}
          showCalibration={false}
          showMeasurements
          showLabels
          labelDimension={null}
          onSelectMeasurement={vi.fn()}
          onCalibrationReferencePointsChange={vi.fn()}
          onCalibrationReferenceDragCancellationChange={vi.fn()}
          onMeasurementEditActiveChange={vi.fn()}
          onWholeMeasurementDragCancellationChange={onCancellation}
          onVertexDragCancellationChange={vi.fn()}
        />
      </Layer>,
    );
    // The drag code is loaded on demand.
    await act(async () => {
      await import("./labelDrag");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const label = () => stage.findOne(".measurement-preview-label")!;
    await act(async () => {
      stage.setPointersPositions(new MouseEvent("mousedown", { clientX: 10, clientY: 10 }));
      label().fire("mousedown", { evt: new MouseEvent("mousedown") });
    });
    await dragThenRemove(label);
    expect(captured.setMeasurementLabelOffset).not.toHaveBeenCalled();
    expect(onCancellation).toHaveBeenLastCalledWith("m-1", null);
  });
});
