import { useMemo } from "react";
import type { Measurement, MeasurementStrokeStyle, Point } from "../../types/domain";
import { isAreaMeasurement } from "../../utils/geometry";
import { ellipseParams } from "../../utils/quickShapesCore";
import { measurementOutlinePoints } from "../../utils/quickShapesOutline";
import { strokeDashPattern } from "../../utils/measurementStyle";
import {
  setFocusedCountItem,
  setSelectedCountItem,
  useFocusedCountItemIndex,
} from "./countItemFocus";
import { useHoveredCutoutIndex, useHoveredSegmentIndex } from "./measurementFocus";
import styles from "./MeasurementSilhouette.module.css";

export interface MeasurementSilhouetteProps {
  measurement: Measurement;
  color: string;
  fillOpacity: number;
  strokeStyle: MeasurementStrokeStyle;
  /** Compact caption in the bottom-right corner (banner variant only). */
  caption?: string;
  /** Visual framing: `compact` sits beside Details hero metrics; `banner` leads the Properties dialog. */
  variant?: "compact" | "banner";
}

const VIEW_W = 240;
const VIEW_H = 84;
const PAD = 14;

function pointsBounds(points: readonly Point[]) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 1, minY: 0, maxY: 1 };
  return { minX, maxX, minY, maxY };
}

function ringPathD(points: readonly Point[], project: (p: Point) => Point): string {
  if (points.length === 0) return "";
  return `${points
    .map((pt, index) => {
      const p = project(pt);
      return `${index === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(" ")} Z`;
}

function openPathD(points: readonly Point[], project: (p: Point) => Point): string {
  if (points.length === 0) return "";
  return points
    .map((pt, index) => {
      const p = project(pt);
      return `${index === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(" ");
}

export function MeasurementSilhouette({
  measurement,
  color,
  fillOpacity,
  strokeStyle,
  caption,
  variant = "banner",
}: MeasurementSilhouetteProps) {
  const viewW = variant === "compact" ? 96 : VIEW_W;
  const viewH = variant === "compact" ? 64 : VIEW_H;
  const pad = variant === "compact" ? 10 : PAD;
  const hoveredCutoutIndex = useHoveredCutoutIndex(measurement.id);
  const hoveredSegmentIndex = useHoveredSegmentIndex(measurement.id);
  const focusedItemIndex = useFocusedCountItemIndex(measurement.id);

  const projected = useMemo(() => {
    const allPts: Point[] = [...measurement.points];
    if (isAreaMeasurement(measurement) && measurement.cutouts?.length) {
      for (const cutout of measurement.cutouts) allPts.push(...cutout.points);
    }
    const bounds = pointsBounds(allPts);
    const spanX = Math.max(bounds.maxX - bounds.minX, 1e-6);
    const spanY = Math.max(bounds.maxY - bounds.minY, 1e-6);
    const availW = viewW - pad * 2;
    const availH = viewH - pad * 2;
    const scale =
      bounds.maxX === bounds.minX && bounds.maxY === bounds.minY
        ? 1
        : Math.min(availW / spanX, availH / spanY);
    const offsetX = (viewW - spanX * scale) / 2;
    const offsetY = (viewH - spanY * scale) / 2;
    const project = (pt: Point): Point => ({
      x:
        bounds.maxX === bounds.minX
          ? viewW / 2
          : offsetX + (pt.x - bounds.minX) * scale,
      y:
        bounds.maxY === bounds.minY
          ? viewH / 2
          : offsetY + (pt.y - bounds.minY) * scale,
    });
    return { project };
  }, [measurement, pad, viewH, viewW]);

  const dash = strokeDashPattern(strokeStyle)?.join(" ");
  const clampedFill = Math.max(0.06, Math.min(0.85, fillOpacity));

  const outerShape = useMemo(() => {
    const { project } = projected;
    if (measurement.type === "count" || measurement.points.length === 0) return null;
    if (measurement.type === "line" || measurement.type === "polyline") {
      return { closed: false, d: openPathD(measurement.points, project) };
    }
    if (measurement.type === "ellipse") {
      const { cx, cy, rx, ry } = ellipseParams(measurement.points);
      const center = project({ x: cx, y: cy });
      const edgeX = project({ x: cx + rx, y: cy });
      const edgeY = project({ x: cx, y: cy + ry });
      const prx = Math.max(1, Math.abs(edgeX.x - center.x));
      const pry = Math.max(1, Math.abs(edgeY.y - center.y));
      const d = `M${(center.x + prx).toFixed(1)},${center.y.toFixed(1)} A${prx.toFixed(1)},${pry.toFixed(1)} 0 1,0 ${(center.x - prx).toFixed(1)},${center.y.toFixed(1)} A${prx.toFixed(1)},${pry.toFixed(1)} 0 1,0 ${(center.x + prx).toFixed(1)},${center.y.toFixed(1)} Z`;
      return { closed: true, d };
    }
    if (measurement.type === "cloud") {
      const outline = measurementOutlinePoints("cloud", measurement.points, 0.5);
      return { closed: true, d: ringPathD(outline, project) };
    }
    return { closed: true, d: ringPathD(measurement.points, project) };
  }, [measurement, projected]);

  const cutoutPaths = useMemo(() => {
    if (!isAreaMeasurement(measurement) || !measurement.cutouts?.length) return [];
    const { project } = projected;
    return measurement.cutouts.map((cutout) => {
      if (cutout.type === "ellipse") {
        const { cx, cy, rx, ry } = ellipseParams(cutout.points);
        const center = project({ x: cx, y: cy });
        const edgeX = project({ x: cx + rx, y: cy });
        const edgeY = project({ x: cx, y: cy + ry });
        const prx = Math.max(0.5, Math.abs(edgeX.x - center.x));
        const pry = Math.max(0.5, Math.abs(edgeY.y - center.y));
        return `M${(center.x + prx).toFixed(1)},${center.y.toFixed(1)} A${prx.toFixed(1)},${pry.toFixed(1)} 0 1,0 ${(center.x - prx).toFixed(1)},${center.y.toFixed(1)} A${prx.toFixed(1)},${pry.toFixed(1)} 0 1,0 ${(center.x + prx).toFixed(1)},${center.y.toFixed(1)} Z`;
      }
      return ringPathD(cutout.points, project);
    });
  }, [measurement, projected]);

  const lineProjection = useMemo(() => {
    if (measurement.type !== "line" || measurement.points.length < 2) return null;
    const a = projected.project(measurement.points[0]!);
    const b = projected.project(measurement.points[1]!);
    return { a, b };
  }, [measurement, projected]);

  const segmentHighlight = useMemo(() => {
    if (
      hoveredSegmentIndex < 0 ||
      (measurement.type !== "line" &&
        measurement.type !== "polyline" &&
        measurement.type !== "polygon")
    ) {
      return null;
    }
    const a = measurement.points[hoveredSegmentIndex];
    const b =
      measurement.type === "polygon"
        ? measurement.points[(hoveredSegmentIndex + 1) % measurement.points.length]
        : measurement.points[hoveredSegmentIndex + 1];
    if (!a || !b) return null;
    return { a: projected.project(a), b: projected.project(b) };
  }, [hoveredSegmentIndex, measurement, projected]);

  const combinedAreaPath =
    outerShape?.closed && cutoutPaths.length > 0
      ? [outerShape.d, ...cutoutPaths].join(" ")
      : outerShape?.d;

  return (
    <div
      className={`${styles.frame} ${variant === "compact" ? styles.compact : styles.banner}`}
      data-measurement-silhouette
    >
      <svg
        className={styles.svg}
        viewBox={`0 0 ${viewW} ${viewH}`}
        role="img"
        aria-label={`Shape preview of ${measurement.name}`}
      >
        {lineProjection &&
          Math.abs(lineProjection.b.x - lineProjection.a.x) > 4 &&
          Math.abs(lineProjection.b.y - lineProjection.a.y) > 4 && (
            <path
              d={`M${lineProjection.a.x.toFixed(1)},${lineProjection.a.y.toFixed(1)} H${lineProjection.b.x.toFixed(1)} V${lineProjection.b.y.toFixed(1)}`}
              fill="none"
              stroke="var(--color-divider)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

        {outerShape && combinedAreaPath && (
          <path
            d={combinedAreaPath}
            fill={outerShape.closed ? color : "none"}
            fillOpacity={outerShape.closed ? clampedFill : 0}
            fillRule={cutoutPaths.length > 0 ? "evenodd" : undefined}
            stroke={color}
            strokeWidth="2"
            strokeDasharray={dash}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {cutoutPaths.map((d, index) =>
          index === hoveredCutoutIndex ? (
            <path
              key={index}
              d={d}
              fill="var(--color-accent)"
              fillOpacity={0.22}
              stroke="var(--color-accent)"
              strokeWidth="2"
              data-silhouette-cutout-active={index}
            />
          ) : null,
        )}

        {segmentHighlight && (
          <line
            x1={segmentHighlight.a.x}
            y1={segmentHighlight.a.y}
            x2={segmentHighlight.b.x}
            y2={segmentHighlight.b.y}
            stroke="var(--color-accent)"
            strokeWidth="3"
            strokeLinecap="round"
            data-silhouette-segment-active={hoveredSegmentIndex}
          />
        )}

        {measurement.type === "count" &&
          measurement.points.map((pt, index) => {
            const p = projected.project(pt);
            const active = index === focusedItemIndex;
            return (
              <g
                key={index}
                className={styles.pointHit}
                onPointerEnter={() => setFocusedCountItem({ measurementId: measurement.id, index })}
                onPointerLeave={() => setFocusedCountItem(null)}
                onClick={() => setSelectedCountItem({ measurementId: measurement.id, index })}
              >
                {active && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r="6"
                    fill="none"
                    stroke="var(--color-accent)"
                    strokeWidth="1.5"
                    data-silhouette-point-active={index}
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="3.2"
                  fill="var(--color-surface-panel)"
                  stroke={active ? "var(--color-accent)" : color}
                  strokeWidth="1.5"
                />
              </g>
            );
          })}
      </svg>
      {variant === "banner" && caption && <span className={styles.caption}>{caption}</span>}
    </div>
  );
}
