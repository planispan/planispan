import { useSyncExternalStore } from "react";

export interface MeasurementIndexRef {
  measurementId: string;
  index: number;
}

export interface MeasurementColorPreviewRef {
  measurementId: string;
  color: string;
}

export interface MeasurementOpacityPreviewRef {
  measurementId: string;
  fillOpacity: number;
}

let hoveredCutout: MeasurementIndexRef | null = null;
let hoveredSegment: MeasurementIndexRef | null = null;
let colorPreview: MeasurementColorPreviewRef | null = null;
let opacityPreview: MeasurementOpacityPreviewRef | null = null;

const cutoutListeners = new Set<() => void>();
const segmentListeners = new Set<() => void>();
const previewListeners = new Set<() => void>();

function notify(listeners: Set<() => void>) {
  listeners.forEach((listener) => listener());
}

/** Highlights a cutout on the plan and mini-silhouette while hovering its row in Details. */
export function setHoveredCutout(next: MeasurementIndexRef | null): void {
  if (
    hoveredCutout?.measurementId === next?.measurementId &&
    hoveredCutout?.index === next?.index
  ) {
    return;
  }
  hoveredCutout = next;
  notify(cutoutListeners);
}

export function useHoveredCutoutIndex(measurementId: string): number {
  return useSyncExternalStore(
    (listener) => {
      cutoutListeners.add(listener);
      return () => cutoutListeners.delete(listener);
    },
    () => (hoveredCutout?.measurementId === measurementId ? hoveredCutout.index : -1),
    () => -1,
  );
}

/** Highlights a segment on the plan and mini-silhouette while hovering its row in Details. */
export function setHoveredSegment(next: MeasurementIndexRef | null): void {
  if (
    hoveredSegment?.measurementId === next?.measurementId &&
    hoveredSegment?.index === next?.index
  ) {
    return;
  }
  hoveredSegment = next;
  notify(segmentListeners);
}

export function useHoveredSegmentIndex(measurementId: string): number {
  return useSyncExternalStore(
    (listener) => {
      segmentListeners.add(listener);
      return () => segmentListeners.delete(listener);
    },
    () => (hoveredSegment?.measurementId === measurementId ? hoveredSegment.index : -1),
    () => -1,
  );
}

/** Live color preview while dragging in ColorPicker without creating Undo steps. */
export function setMeasurementColorPreview(next: MeasurementColorPreviewRef | null): void {
  if (colorPreview?.measurementId === next?.measurementId && colorPreview?.color === next?.color) {
    return;
  }
  colorPreview = next;
  notify(previewListeners);
}

export function useMeasurementColorPreview(measurementId: string): string | null {
  return useSyncExternalStore(
    (listener) => {
      previewListeners.add(listener);
      return () => previewListeners.delete(listener);
    },
    () => (colorPreview?.measurementId === measurementId ? colorPreview.color : null),
    () => null,
  );
}

/** Live fill-opacity preview while dragging the opacity slider without creating Undo steps. */
export function setMeasurementFillOpacityPreview(next: MeasurementOpacityPreviewRef | null): void {
  if (
    opacityPreview?.measurementId === next?.measurementId &&
    opacityPreview?.fillOpacity === next?.fillOpacity
  ) {
    return;
  }
  opacityPreview = next;
  notify(previewListeners);
}

export function useMeasurementFillOpacityPreview(measurementId: string): number | null {
  return useSyncExternalStore(
    (listener) => {
      previewListeners.add(listener);
      return () => previewListeners.delete(listener);
    },
    () => (opacityPreview?.measurementId === measurementId ? opacityPreview.fillOpacity : null),
    () => null,
  );
}
