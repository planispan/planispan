import { useState } from "react";
import {
  Button,
  ChevronDownIcon,
  ColorPicker,
  Dialog,
  IconButton,
  Popover,
  RestoreIcon,
  Select,
} from "../../components/ui";
import type {
  AreaDisplay,
  Measurement,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  MeasurementStrokeStyle,
  PageCalibration,
  PageState,
} from "../../types/domain";
import { formatAreaValue, formatDisplayNumber, formatLinearValue, formatVolumeValue } from "../../utils/format";
import {
  formatFillOpacityPercent,
  MEASUREMENT_STROKE_STYLES,
  strokeStyleLabel,
  type MeasurementColorSource,
} from "../../utils/measurementStyle";
import { scaleDisplayMetadata } from "../viewer/scaleDisplay";
import {
  setMeasurementColorPreview,
  useMeasurementColorPreview,
  setMeasurementFillOpacityPreview,
} from "./measurementFocus";
import type {
  GeometryBreakdown,
  IndividualDerivedEntry,
} from "./measurementGeometryDetails";
import type { MeasurementStylePatch } from "./MeasurementDetails";
import { MeasurementSilhouette } from "./MeasurementSilhouette";
import styles from "./MeasurementPropertiesDialog.module.css";

export interface MeasurementPropertiesDialogProps {
  open: boolean;
  onClose: () => void;
  page: PageState;
  measurement: Measurement;
  typeLabel: string;
  pageLabelText: string;
  calibration: PageCalibration | null;
  scaleLabel: string;
  scaleModeLabel: string | null;
  unmeasuredCloud: boolean;
  displayUnit: MeasurementDisplayUnit;
  areaDisplay: AreaDisplay;
  measurementDecimalPlaces: MeasurementDecimalPlaces;
  currency: string | null | undefined;
  resolvedColor: string;
  colorSource: MeasurementColorSource;
  hasCustomColor: boolean;
  isClosed: boolean;
  resolvedFillOpacity: number;
  hasCustomOpacity: boolean;
  resolvedStrokeStyle: MeasurementStrokeStyle;
  hasCustomStrokeStyle: boolean;
  projectColors: readonly string[];
  geometry: GeometryBreakdown;
  derivedEntries: readonly IndividualDerivedEntry[];
  silhouetteCaption?: string;
  assignmentDisabled: boolean;
  canReassignScale: boolean;
  onAssignCalibration?: (calibrationId: string) => void;
  onChangeColor?: (color: string | null) => void;
  onChangeFillOpacity?: (fillOpacity: number | null) => void;
  onChangeStrokeStyle?: (strokeStyle: MeasurementStrokeStyle | null) => void;
  onApplyStyleBulk?: (
    scope: "type" | "page" | "classification",
    style: MeasurementStylePatch,
  ) => void;
  onResetLabelPosition?: () => void;
  onDelete: () => void;
}

function formatMoney(amount: number, currency: string | null | undefined): string {
  if (!currency) return formatDisplayNumber(amount, 2);
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${formatDisplayNumber(amount, 2)} ${currency}`;
  }
}

export function MeasurementPropertiesDialog({
  open,
  onClose,
  page,
  measurement,
  typeLabel,
  pageLabelText,
  calibration,
  scaleLabel,
  scaleModeLabel,
  unmeasuredCloud,
  displayUnit,
  areaDisplay,
  measurementDecimalPlaces,
  currency,
  resolvedColor,
  colorSource,
  hasCustomColor,
  isClosed,
  resolvedFillOpacity,
  hasCustomOpacity,
  resolvedStrokeStyle,
  hasCustomStrokeStyle,
  projectColors,
  geometry,
  derivedEntries,
  silhouetteCaption,
  assignmentDisabled,
  canReassignScale,
  onAssignCalibration,
  onChangeColor,
  onChangeFillOpacity,
  onChangeStrokeStyle,
  onApplyStyleBulk,
  onResetLabelPosition,
  onDelete,
}: MeasurementPropertiesDialogProps) {
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const displayColor = useMeasurementColorPreview(measurement.id) ?? resolvedColor;
  const displayOpacity = opacityDraft ?? resolvedFillOpacity;

  const currentStylePatch: MeasurementStylePatch = {
    ...(hasCustomColor ? { color: measurement.color } : { color: null }),
    ...(isClosed
      ? hasCustomOpacity
        ? { fillOpacity: measurement.fillOpacity }
        : { fillOpacity: null }
      : {}),
    ...(hasCustomStrokeStyle ? { strokeStyle: measurement.strokeStyle } : { strokeStyle: null }),
  };

  const hasAppearanceControls =
    Boolean(onChangeColor) || (isClosed && Boolean(onChangeFillOpacity)) || Boolean(onChangeStrokeStyle);
  const hasPlacementControls = measurement.type !== "count" || Boolean(onResetLabelPosition);

  const statItems: Array<{ label: string; value: string }> = [];
  if (geometry.line) {
    statItems.push(
      { label: "ΔX", value: formatLinearValue(geometry.line.dxMm, displayUnit, measurementDecimalPlaces) },
      { label: "ΔY", value: formatLinearValue(geometry.line.dyMm, displayUnit, measurementDecimalPlaces) },
      { label: "Angle", value: `${geometry.line.angleDeg.toFixed(1)}°` },
    );
  }
  if ((measurement.type === "rectangle" || measurement.type === "ellipse") && geometry.boundsMm) {
    statItems.push({
      label: measurement.type === "ellipse" ? "Axes a × b" : "Width × Height",
      value: `${formatLinearValue(geometry.boundsMm.widthMm, displayUnit, measurementDecimalPlaces)} × ${formatLinearValue(geometry.boundsMm.heightMm, displayUnit, measurementDecimalPlaces)}`,
    });
  }
  if (measurement.type === "polygon" || measurement.type === "cloud") {
    statItems.push({ label: "Vertices", value: String(measurement.points.length) });
    if (geometry.boundsMm) {
      statItems.push({
        label: "Bounding box",
        value: `${formatLinearValue(geometry.boundsMm.widthMm, displayUnit, measurementDecimalPlaces)} × ${formatLinearValue(geometry.boundsMm.heightMm, displayUnit, measurementDecimalPlaces)}`,
      });
    }
  }
  if (geometry.cutoutSummary) {
    statItems.push(
      {
        label: "Outer perimeter",
        value: formatLinearValue(
          geometry.cutoutSummary.outerPerimeterMm,
          displayUnit,
          measurementDecimalPlaces,
        ),
      },
      {
        label: "Cutouts perimeter",
        value: formatLinearValue(
          geometry.cutoutSummary.cutoutsPerimeterMm,
          displayUnit,
          measurementDecimalPlaces,
        ),
      },
    );
  }
  if (measurement.type === "polyline" && geometry.segments.length > 0) {
    statItems.push({ label: "Segments", value: String(geometry.segments.length) });
    if (geometry.longestMm !== undefined) {
      statItems.push({
        label: "Longest",
        value: formatLinearValue(geometry.longestMm, displayUnit, measurementDecimalPlaces),
      });
    }
    if (geometry.shortestMm !== undefined) {
      statItems.push({
        label: "Shortest",
        value: formatLinearValue(geometry.shortestMm, displayUnit, measurementDecimalPlaces),
      });
    }
    if (geometry.averageMm !== undefined) {
      statItems.push({
        label: "Average",
        value: formatLinearValue(geometry.averageMm, displayUnit, measurementDecimalPlaces),
      });
    }
  }

  return (
    <Dialog
      open={open}
      title="Properties"
      className={styles.dialog}
      onClose={() => {
        setOpacityDraft(null);
        setMeasurementColorPreview(null);
        setMeasurementFillOpacityPreview(null);
        onClose();
      }}
      actions={
        <div className={styles.footer}>
          <Button
            variant="dangerSecondary"
            size="compact"
            disabled={assignmentDisabled}
            onClick={() => {
              onClose();
              onDelete();
            }}
          >
            Delete
          </Button>
          <Button variant="primary" size="compact" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <div className={styles.body}>
        <div className={styles.previewCard}>
          {open && (
            <MeasurementSilhouette
              variant="banner"
              measurement={measurement}
              color={displayColor}
              fillOpacity={displayOpacity}
              strokeStyle={resolvedStrokeStyle}
            />
          )}
          <div className={styles.previewMeta}>
            <h3 className={styles.previewName} title={measurement.name}>
              {measurement.name}
            </h3>
            <div className={styles.previewChips}>
              <span className={styles.previewChip}>{typeLabel}</span>
              <span className={styles.previewChip} title={pageLabelText}>Page {pageLabelText}</span>
              {measurement.type !== "count" && (calibration || measurement.type !== "cloud") && (
                <span
                  className={[
                    styles.previewChip,
                    !scaleModeLabel ? styles.previewChipWarning : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {scaleModeLabel ?? "No scale"}
                </span>
              )}
            </div>
            {silhouetteCaption && <span className={styles.caption}>{silhouetteCaption}</span>}
          </div>
        </div>

        {hasAppearanceControls && (
          <section className={styles.section} aria-label="Appearance">
            <h4 className={styles.sectionTitle}>Appearance</h4>
            <dl className={styles.card} aria-label="Measurement properties">
              {onChangeColor && (
                <div className={styles.row}>
                  <dt className={styles.rowLabel}>Color</dt>
                  <dd className={styles.rowControl}>
                    <Popover
                      role="dialog"
                      aria-label={`Color for ${measurement.name}`}
                      placement="bottom-end"
                      initialFocus="container"
                      onOpenChange={(nextOpen) => {
                        if (!nextOpen) setMeasurementColorPreview(null);
                      }}
                      triggerProps={{
                        className: styles.colorTrigger,
                        "aria-label": `Color: ${hasCustomColor ? resolvedColor : colorSource === "classification" ? `Auto (${resolvedColor})` : "Default"}`,
                        disabled: assignmentDisabled,
                      }}
                      trigger={
                        <>
                          <span
                            className={styles.colorSwatch}
                            style={{ backgroundColor: displayColor }}
                            aria-hidden="true"
                          />
                          <span className={styles.colorText}>
                            {hasCustomColor
                              ? resolvedColor
                              : colorSource === "classification"
                                ? "Auto"
                                : "Default"}
                          </span>
                          <ChevronDownIcon />
                        </>
                      }
                    >
                      <ColorPicker
                        label={`Color for ${measurement.name}`}
                        value={resolvedColor}
                        previousValue={resolvedColor}
                        projectColors={projectColors}
                        disabled={assignmentDisabled}
                        onPreview={(hex) =>
                          setMeasurementColorPreview({ measurementId: measurement.id, color: hex })
                        }
                        onCommit={(hex) => {
                          setMeasurementColorPreview(null);
                          onChangeColor(hex);
                        }}
                      />
                    </Popover>
                    <span className={styles.resetAction}>
                      <IconButton
                        icon={<RestoreIcon />}
                        aria-label="Reset color"
                        tooltip={hasCustomColor ? "Reset color" : undefined}
                        disabled={assignmentDisabled || !hasCustomColor}
                        disabledReason="Already using default color"
                        onClick={() => onChangeColor(null)}
                      />
                    </span>
                  </dd>
                </div>
              )}

              {isClosed && onChangeFillOpacity && (
                <div className={styles.row}>
                  <dt className={styles.rowLabel}>Fill opacity</dt>
                  <dd className={styles.rowControl}>
                    <div className={styles.opacityControl}>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        aria-label="Fill opacity"
                        className={styles.opacitySlider}
                        value={Math.round(displayOpacity * 100)}
                        disabled={assignmentDisabled}
                        onChange={(event) => {
                          const value = Number(event.target.value) / 100;
                          setOpacityDraft(value);
                          setMeasurementFillOpacityPreview({
                            measurementId: measurement.id,
                            fillOpacity: value,
                          });
                        }}
                        onPointerUp={() => {
                          if (opacityDraft === null) return;
                          const committed = opacityDraft;
                          setOpacityDraft(null);
                          setMeasurementFillOpacityPreview(null);
                          onChangeFillOpacity(committed);
                        }}
                        onKeyUp={() => {
                          if (opacityDraft === null) return;
                          const committed = opacityDraft;
                          setOpacityDraft(null);
                          setMeasurementFillOpacityPreview(null);
                          onChangeFillOpacity(committed);
                        }}
                        onBlur={() => {
                          if (opacityDraft === null) return;
                          const committed = opacityDraft;
                          setOpacityDraft(null);
                          setMeasurementFillOpacityPreview(null);
                          onChangeFillOpacity(committed);
                        }}
                      />
                      <span className={styles.opacityValue}>
                        {formatFillOpacityPercent(displayOpacity)}
                      </span>
                    </div>
                    <span className={styles.resetAction}>
                      <IconButton
                        icon={<RestoreIcon />}
                        aria-label="Reset fill opacity"
                        tooltip={hasCustomOpacity ? "Reset fill opacity" : undefined}
                        disabled={assignmentDisabled || !hasCustomOpacity}
                        disabledReason="Already using default opacity"
                        onClick={() => {
                          setOpacityDraft(null);
                          setMeasurementFillOpacityPreview(null);
                          onChangeFillOpacity(null);
                        }}
                      />
                    </span>
                  </dd>
                </div>
              )}

              {onChangeStrokeStyle && (
                <div className={styles.row}>
                  <dt className={styles.rowLabel}>Stroke style</dt>
                  <dd className={styles.rowControl}>
                    <Select<MeasurementStrokeStyle>
                      label="Stroke style"
                      className={styles.select}
                      value={resolvedStrokeStyle}
                      disabled={assignmentDisabled}
                      options={MEASUREMENT_STROKE_STYLES.map((style) => ({
                        value: style,
                        label: strokeStyleLabel(style),
                      }))}
                      onChange={(nextStyle) => onChangeStrokeStyle(nextStyle)}
                    />
                    <span className={styles.resetAction}>
                      <IconButton
                        icon={<RestoreIcon />}
                        aria-label="Reset stroke style"
                        tooltip={hasCustomStrokeStyle ? "Reset stroke style" : undefined}
                        disabled={assignmentDisabled || !hasCustomStrokeStyle}
                        disabledReason="Already using solid stroke"
                        onClick={() => onChangeStrokeStyle(null)}
                      />
                    </span>
                  </dd>
                </div>
              )}

              {onApplyStyleBulk && (
                <div className={styles.bulkRow}>
                  <dt className={styles.rowLabel}>Apply style to</dt>
                  <dd className={styles.bulkActions}>
                    <Button
                      size="compact"
                      variant="ghost"
                      disabled={assignmentDisabled}
                      onClick={() => onApplyStyleBulk("type", currentStylePatch)}
                    >
                      Same type
                    </Button>
                    <Button
                      size="compact"
                      variant="ghost"
                      disabled={assignmentDisabled}
                      onClick={() => onApplyStyleBulk("page", currentStylePatch)}
                    >
                      This page
                    </Button>
                    {measurement.classificationValueIds.length > 0 && (
                      <Button
                        size="compact"
                        variant="ghost"
                        disabled={assignmentDisabled}
                        onClick={() => onApplyStyleBulk("classification", currentStylePatch)}
                      >
                        Same class
                      </Button>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {hasPlacementControls && (
          <section className={styles.section} aria-label="Scale and label">
            <h4 className={styles.sectionTitle}>Scale &amp; label</h4>
            <dl className={styles.card}>
              {measurement.type !== "count" && (
                <div className={styles.row}>
                  <dt className={styles.rowLabel}>Scale</dt>
                  <dd className={styles.rowControl} title={calibration ? scaleLabel : undefined}>
                    {canReassignScale && onAssignCalibration ? (
                      <Select<string>
                        label="Scale"
                        className={styles.scaleSelect}
                        value={measurement.calibrationId ?? ""}
                        options={page.calibrations.map((entry) => {
                          const meta = scaleDisplayMetadata(entry);
                          return {
                            value: entry.id,
                            label: `${entry.name} · ${meta.ratioLabel}`,
                          };
                        })}
                        onChange={onAssignCalibration}
                      />
                    ) : (
                      <span
                        className={[
                          styles.rowValue,
                          !calibration && measurement.type !== "cloud" ? styles.rowValueWarning : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {scaleLabel}
                      </span>
                    )}
                  </dd>
                </div>
              )}
              {onResetLabelPosition && (
                <div className={styles.row}>
                  <dt className={styles.rowLabel}>Label</dt>
                  <dd className={styles.rowControl}>
                    <span
                      className={[
                        styles.rowValue,
                        !measurement.labelOffset ? styles.rowValueMuted : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      {measurement.labelOffset ? "Moved" : "Auto"}
                    </span>
                    <span className={styles.resetAction}>
                      <IconButton
                        icon={<RestoreIcon />}
                        aria-label="Reset label position"
                        tooltip={measurement.labelOffset ? "Reset label position" : undefined}
                        disabled={assignmentDisabled || !measurement.labelOffset}
                        disabledReason="Label is already at its default position"
                        onClick={onResetLabelPosition}
                      />
                    </span>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {(statItems.length > 0 || (measurement.type === "cloud" && !unmeasuredCloud)) && (
          <section className={styles.section} aria-label="Geometry">
            <h4 className={styles.sectionTitle}>Geometry</h4>
            {statItems.length > 0 && (
              <dl className={styles.statsGrid}>
                {statItems.map((item) => (
                  <div key={item.label} className={styles.statCell}>
                    <dt>{item.label}</dt>
                    <dd>{item.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {measurement.type === "cloud" && !unmeasuredCloud && (
              <p className={styles.approxNote}>
                Approximate: straight edges between cloud corners (scallops ignored).
              </p>
            )}
          </section>
        )}

        {derivedEntries.length > 0 && (
          <section className={styles.section} aria-label="Derived and cost">
            <h4 className={styles.sectionTitle}>Derived &amp; cost</h4>
            <div className={styles.card}>
              {derivedEntries.map((entry) => (
                <div key={entry.valueId} className={styles.derivedEntry}>
                  <div className={styles.derivedHeader}>
                    <span className={styles.derivedTitle}>
                      {entry.dimensionName} · {entry.valueName}
                    </span>
                    {entry.priceAmount !== null && entry.priceUnit && (
                      <span className={styles.derivedMeta}>
                        {formatMoney(entry.priceAmount, currency)}/{entry.priceUnit}
                      </span>
                    )}
                  </div>
                  {(entry.derivationFactorMm !== null ||
                    entry.wastePercent !== undefined ||
                    entry.slopeFactor !== undefined) && (
                    <span className={styles.derivedMeta}>
                      {[
                        entry.derivationFactorMm !== null &&
                          entry.derivationSource &&
                          `${entry.derivationSource} × ${formatLinearValue(entry.derivationFactorMm, displayUnit, measurementDecimalPlaces)}`,
                        entry.wastePercent !== undefined && `+${entry.wastePercent}% waste`,
                        entry.slopeFactor !== undefined && `${entry.slopeFactor}× slope`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                  <div className={styles.derivedValues}>
                    {entry.derivedAreaMm2 !== null && (
                      <span>
                        Derived area:{" "}
                        {formatAreaValue(
                          entry.derivedAreaMm2,
                          displayUnit,
                          areaDisplay,
                          measurementDecimalPlaces,
                        )}
                      </span>
                    )}
                    {entry.derivedVolumeMm3 !== null && (
                      <span>
                        Derived volume:{" "}
                        {formatVolumeValue(
                          entry.derivedVolumeMm3,
                          displayUnit,
                          measurementDecimalPlaces,
                        )}
                      </span>
                    )}
                    {entry.estimatedCost !== null && (
                      <span>Est. cost: {formatMoney(entry.estimatedCost, currency)}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}
