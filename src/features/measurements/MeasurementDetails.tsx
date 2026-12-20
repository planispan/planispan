import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppPreferences, useNumberFormatKey } from "../../utils/appPreferences";
import {
  AnchoredMenu,
  ArrowLeftIcon,
  Button,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ColorPicker,
  CopyIcon,
  IconButton,
  Input,
  MoveToIcon,
  PencilIcon,
  PlusIcon,
  Popover,
  RestoreIcon,
  SaveIcon,
  SearchIcon,
  Select,
  Textarea,
  TrashIcon,
} from "../../components/ui";
import type {
  AreaDisplay,
  AreaMeasurementType,
  ClassificationCatalog,
  ClassificationValueRates,
  Measurement,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  MeasurementStrokeStyle,
  PageState,
} from "../../types/domain";
import { getMeasurementCalibration, isCloudMeasured } from "../../utils/calibration";
import { countItemLabel, countItemName } from "../../utils/countItems";
import {
  formatAreaValue,
  formatDisplayNumber,
  formatLinearValue,
  formatVolumeValue,
} from "../../utils/format";
import {
  cutoutResultsMm,
  isAreaMeasurement,
  measurementPathSpecs,
  measurementResultsMm,
} from "../../utils/geometry";
import {
  collectProjectColors,
  findAutoColorDimension,
  formatFillOpacityPercent,
  isHexColor,
  MEASUREMENT_STROKE_STYLES,
  resolveMeasurementColor,
  resolveMeasurementColorSource,
  resolveMeasurementFillOpacity,
  resolveMeasurementStrokeStyle,
  strokeStyleLabel,
} from "../../utils/measurementStyle";
import { effectivePageLabel } from "../../utils/pageLabels";
import { scaleDisplayMetadata } from "../viewer/scaleDisplay";
import { ToolIcon } from "../viewer/ToolIcon";
import { setFocusedCountItem, setSelectedCountItem, useSelectedCountItem } from "./countItemFocus";
import {
  setHoveredCutout,
  setHoveredSegment,
  setMeasurementColorPreview,
  setMeasurementFillOpacityPreview,
} from "./measurementFocus";
import {
  computeGeometryBreakdown,
  computeMeasurementDerivedEntries,
} from "./measurementGeometryDetails";
import { MeasurementSilhouette } from "./MeasurementSilhouette";
import { VisibilityIcon } from "./VisibilityIcon";
import type { WorkspaceModule } from "../../app/workspaceState";
import { workspaceModuleLabel } from "../../app/WorkspacePanel";
import styles from "./MeasurementDetails.module.css";

export interface MeasurementStylePatch {
  color?: string | null;
  fillOpacity?: number | null;
  strokeStyle?: MeasurementStrokeStyle | null;
}

export interface MeasurementDetailsProps {
  page: PageState;
  pages?: Readonly<Record<number, PageState>>;
  pageLabelOverrides?: Readonly<Record<number, string>>;
  sourcePageLabels?: readonly string[] | null;
  measurement: Measurement;
  displayUnit: MeasurementDisplayUnit;
  areaDisplay: AreaDisplay;
  /** Whether revision clouds are measured (a project setting). */
  measureClouds?: boolean;
  measurementDecimalPlaces: MeasurementDecimalPlaces;
  catalog: ClassificationCatalog;
  rates?: readonly ClassificationValueRates[];
  currency?: string | null;
  colorClassificationDimensionId?: string | null;
  returnModule: WorkspaceModule;
  assignmentDisabled?: boolean;
  onBack: () => void;
  onLocate?: (pointIndex?: number) => void;
  onToggleVisibility?: () => void;
  onSaveNote: (note: string) => void;
  onAssignCalibration?: (calibrationId: string) => void;
  onChangeColor?: (color: string | null) => void;
  onChangeFillOpacity?: (fillOpacity: number | null) => void;
  onChangeStrokeStyle?: (strokeStyle: MeasurementStrokeStyle | null) => void;
  onApplyStyleBulk?: (
    scope: "type" | "page" | "classification",
    style: MeasurementStylePatch,
  ) => void;
  onResetLabelPosition?: () => void;
  onRemoveCountItem?: (index: number) => void;
  onRenameCountItem?: (index: number, name: string) => void;
  onRenameCountItems?: (names: readonly string[]) => void;
  onMoveCountItem?: (index: number, targetId: string) => void;
  onAddCountItems?: () => void;
  addCountItemsDisabledReason?: string;
  onStartPolygonCutout?: (shape?: AreaMeasurementType) => void;
  polygonCutoutDisabledReason?: string;
  onRemovePolygonCutout?: (cutoutIndex: number) => void;
  onDelete: () => void;
}

const COUNT_ITEMS_PER_PAGE = 50;
const NOTE_AUTOSAVE_DEBOUNCE_MS = 500;
const CUTOUT_SHAPES: readonly { type: AreaMeasurementType; label: string }[] = [
  { type: "polygon", label: "Polygon" },
  { type: "rectangle", label: "Rectangle" },
  { type: "ellipse", label: "Ellipse" },
];

function LocateIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="5" />
      <circle cx="10" cy="10" r="1.5" fill="currentColor" stroke="none" />
      <path d="M10 2.5v2.5M10 15v2.5M2.5 10H5M15 10h2.5" />
    </svg>
  );
}

function MoreActionsIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <circle cx="4" cy="10" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="16" cy="10" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  );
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

function CountItemNameEditor({
  index,
  name,
  onCommit,
  onCancel,
}: {
  index: number;
  name: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);
  const finishedRef = useRef(false);

  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);

  function finish(commit: boolean) {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (commit) onCommit(draft);
    else onCancel();
  }

  return (
    <form
      className={styles.itemNameForm}
      aria-label={`Rename item ${index + 1}`}
      onSubmit={(event) => {
        event.preventDefault();
        finish(true);
      }}
    >
      <Input
        ref={inputRef}
        value={draft}
        placeholder={`Item ${index + 1}`}
        aria-label={`Name of item ${index + 1}`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }}
      />
    </form>
  );
}

export function MeasurementDetails({
  page,
  pages,
  pageLabelOverrides,
  sourcePageLabels = null,
  measurement,
  displayUnit,
  areaDisplay,
  measureClouds = false,
  measurementDecimalPlaces,
  catalog,
  rates,
  currency = null,
  colorClassificationDimensionId = null,
  returnModule,
  assignmentDisabled = false,
  onBack,
  onLocate,
  onToggleVisibility,
  onSaveNote,
  onAssignCalibration,
  onChangeColor,
  onChangeFillOpacity,
  onChangeStrokeStyle,
  onApplyStyleBulk,
  onResetLabelPosition,
  onRemoveCountItem,
  onRenameCountItem,
  onRenameCountItems,
  onMoveCountItem,
  onAddCountItems,
  addCountItemsDisabledReason,
  onStartPolygonCutout,
  polygonCutoutDisabledReason,
  onRemovePolygonCutout,
  onDelete,
}: MeasurementDetailsProps) {
  useNumberFormatKey();
  const { defaultMeasurementColor, defaultCloudColor } = useAppPreferences();

  // ---- Note autosave + embedded explicit save ----
  const savedNote = measurement.note ?? "";
  const [note, setNote] = useState(savedNote);
  const [noteSource, setNoteSource] = useState({ id: measurement.id, note: savedNote });
  if (noteSource.id !== measurement.id || noteSource.note !== savedNote) {
    setNoteSource({ id: measurement.id, note: savedNote });
    setNote(savedNote);
  }
  const latestNoteRef = useRef({ id: measurement.id, note, savedNote, onSaveNote });
  const noteTimerRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    latestNoteRef.current = { id: measurement.id, note, savedNote, onSaveNote };
  });
  function flushNoteNow(draftOverride?: string) {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    const current = latestNoteRef.current;
    const text = draftOverride ?? current.note;
    if (text.trim() !== current.savedNote) {
      current.onSaveNote(text);
    }
  }
  useEffect(() => {
    return () => {
      if (noteTimerRef.current !== null) {
        window.clearTimeout(noteTimerRef.current);
        noteTimerRef.current = null;
      }
      const current = latestNoteRef.current;
      if (current.note.trim() !== current.savedNote) {
        current.onSaveNote(current.note);
      }
    };
  }, [measurement.id]);
  const noteDirty = note.trim() !== savedNote;

  // ---- Color / style resolution ----
  const autoColorDimension = useMemo(
    () => findAutoColorDimension(catalog, colorClassificationDimensionId),
    [catalog, colorClassificationDimensionId],
  );
  const colorOptions = useMemo(
    () => ({ autoColorDimension, defaultMeasurementColor, defaultCloudColor }),
    [autoColorDimension, defaultMeasurementColor, defaultCloudColor],
  );
  const resolvedColor = resolveMeasurementColor(measurement, colorOptions);
  const colorSource = resolveMeasurementColorSource(measurement, colorOptions);
  const hasCustomColor = isHexColor(measurement.color);
  const isClosed = measurementPathSpecs[measurement.type].closed;
  const resolvedFillOpacity = resolveMeasurementFillOpacity(measurement);
  const hasCustomOpacity = measurement.fillOpacity !== undefined;
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const displayOpacity = opacityDraft ?? resolvedFillOpacity;
  const resolvedStrokeStyle = resolveMeasurementStrokeStyle(measurement);
  const hasCustomStrokeStyle = measurement.strokeStyle !== undefined;
  const projectColors = useMemo(
    () => collectProjectColors(pages ?? { [page.pageNumber]: page }, catalog),
    [catalog, page, pages],
  );

  // Clear live previews when switching measurements or unmounting.
  useEffect(() => {
    return () => {
      setMeasurementColorPreview(null);
      setMeasurementFillOpacityPreview(null);
      setHoveredCutout(null);
      setHoveredSegment(null);
    };
  }, [measurement.id]);

  // ---- Calibration & results (computed directly, no `.split(" · ")`) ----
  const calibration = getMeasurementCalibration(page, measurement);
  const unmeasuredCloud =
    measurement.type === "cloud" && !isCloudMeasured(measurement, calibration, measureClouds);
  const scaleUnavailable =
    measurement.type !== "count" && !unmeasuredCloud && !calibration;
  const scaleMetadata = calibration ? scaleDisplayMetadata(calibration) : null;
  const scaleLabel =
    calibration && scaleMetadata
      ? `${calibration.name} · ${scaleMetadata.ratioLabel}`
      : measurement.type === "cloud"
        ? "None"
        : "Scale unavailable";
  const pageLabelText =
    effectivePageLabel(page.pageNumber, pageLabelOverrides ?? {}, sourcePageLabels) ||
    String(page.pageNumber);
  const resultsMm = useMemo(
    () =>
      measurement.type === "count" || unmeasuredCloud || !calibration
        ? { lengthMm: null, perimeterMm: null, areaMm2: null }
        : measurementResultsMm(measurement, calibration),
    [calibration, measurement, unmeasuredCloud],
  );
  const geometry = useMemo(
    () => computeGeometryBreakdown(measurement, unmeasuredCloud ? null : calibration),
    [calibration, measurement, unmeasuredCloud],
  );
  const derivedEntries = useMemo(
    () =>
      computeMeasurementDerivedEntries(
        measurement,
        unmeasuredCloud ? null : calibration,
        catalog,
        rates,
      ),
    [calibration, catalog, measurement, rates, unmeasuredCloud],
  );
  const typeLabel = measurementPathSpecs[measurement.type].label;

  const formattedArea =
    resultsMm.areaMm2 !== null
      ? formatAreaValue(resultsMm.areaMm2, displayUnit, areaDisplay, measurementDecimalPlaces)
      : null;
  const formattedPerimeter =
    resultsMm.perimeterMm !== null
      ? formatLinearValue(resultsMm.perimeterMm, displayUnit, measurementDecimalPlaces)
      : null;
  const formattedLength =
    resultsMm.lengthMm !== null
      ? formatLinearValue(resultsMm.lengthMm, displayUnit, measurementDecimalPlaces)
      : null;
  const countNamed =
    measurement.type === "count"
      ? measurement.points.reduce(
          (total, _, index) => total + (countItemName(measurement, index) ? 1 : 0),
          0,
        )
      : 0;
  const countUnnamed = measurement.type === "count" ? measurement.points.length - countNamed : 0;

  const copyValueText =
    measurement.type === "count"
      ? `${measurement.points.length} ${measurement.points.length === 1 ? "item" : "items"}`
      : formattedArea ?? formattedLength ?? formattedPerimeter ?? "";

  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);
  function copyText(text: string) {
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
  }

  const silhouetteCaption = useMemo(() => {
    if (geometry.line) {
      const dx = formatLinearValue(geometry.line.dxMm, displayUnit, measurementDecimalPlaces);
      const dy = formatLinearValue(geometry.line.dyMm, displayUnit, measurementDecimalPlaces);
      const angle = `${geometry.line.angleDeg.toFixed(1)}°`;
      return `ΔX ${dx} · ΔY ${dy} · ∠${angle}`;
    }
    if (geometry.boundsMm && measurement.type !== "count") {
      const w = formatLinearValue(geometry.boundsMm.widthMm, displayUnit, measurementDecimalPlaces);
      const h = formatLinearValue(
        geometry.boundsMm.heightMm,
        displayUnit,
        measurementDecimalPlaces,
      );
      return `${w} × ${h}`;
    }
    return undefined;
  }, [displayUnit, geometry.boundsMm, geometry.line, measurement.type, measurementDecimalPlaces]);

  // ---- Collapsible segments ----
  const [segmentsOpen, setSegmentsOpen] = useState(false);

  // ---- Items state (search, batch rename, pagination, focus) ----
  const otherCounts = useMemo(
    () =>
      page.measurements.filter(
        (candidate) => candidate.type === "count" && candidate.id !== measurement.id,
      ),
    [page.measurements, measurement.id],
  );
  const selectedItem = useSelectedCountItem();
  const selectedItemIndex =
    selectedItem?.measurementId === measurement.id ? selectedItem.index : -1;
  const [itemSearchOpen, setItemSearchOpen] = useState(false);
  const [itemQuery, setItemQuery] = useState("");
  const [batchRenameOpen, setBatchRenameOpen] = useState(false);
  const [batchPrefix, setBatchPrefix] = useState("Item ");
  const [batchStart, setBatchStart] = useState("1");

  const filteredItemIndices = useMemo(() => {
    const all = measurement.points.map((_, index) => index);
    if (measurement.type !== "count") return all;
    const term = itemQuery.trim().toLowerCase();
    if (!term) return all;
    return all.filter((index) => {
      const label = countItemLabel(measurement, index).toLowerCase();
      return label.includes(term) || `#${index + 1}`.includes(term);
    });
  }, [itemQuery, measurement]);

  const selectedPos =
    selectedItemIndex >= 0 ? filteredItemIndices.indexOf(selectedItemIndex) : -1;
  const selectedPage = Math.max(0, Math.floor(Math.max(0, selectedPos) / COUNT_ITEMS_PER_PAGE));
  const [itemPage, setItemPage] = useState(selectedPage);
  const [previousItem, setPreviousItem] = useState(selectedItemIndex);
  if (previousItem !== selectedItemIndex) {
    setPreviousItem(selectedItemIndex);
    if (selectedItemIndex >= 0 && selectedPos >= 0) setItemPage(selectedPage);
  }
  const lastItemPage = Math.max(
    0,
    Math.ceil(filteredItemIndices.length / COUNT_ITEMS_PER_PAGE) - 1,
  );
  const visibleItemPage = Math.min(itemPage, lastItemPage);
  if (itemPage !== visibleItemPage) setItemPage(visibleItemPage);
  const itemsStart = visibleItemPage * COUNT_ITEMS_PER_PAGE;
  const itemsListRef = useRef<HTMLUListElement>(null);
  const [renamingItem, setRenamingItem] = useState<number | null>(null);
  const renameFocusIndexRef = useRef<number | null>(null);
  const [hoveredItem, setHoveredItem] = useState<number | null>(null);
  const [focusedItem, setFocusedItem] = useState<number | null>(null);
  const [itemsMeasurementId, setItemsMeasurementId] = useState(measurement.id);
  if (itemsMeasurementId !== measurement.id) {
    setItemsMeasurementId(measurement.id);
    setItemPage(selectedPage);
    setRenamingItem(null);
    setHoveredItem(null);
    setFocusedItem(null);
    setItemSearchOpen(false);
    setItemQuery("");
    setBatchRenameOpen(false);
  }
  useLayoutEffect(() => {
    renameFocusIndexRef.current = null;
  }, [measurement.id]);
  const activeItem = renamingItem ?? hoveredItem ?? focusedItem;
  const activeItemOnPage = measurement.type === "count" ? activeItem : null;
  useLayoutEffect(() => {
    if (selectedItemIndex < 0) return;
    itemsListRef.current
      ?.querySelector<HTMLElement>('[data-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [measurement.id, selectedItemIndex]);
  useEffect(() => {
    if (activeItemOnPage === null) return;
    setFocusedCountItem({ measurementId: measurement.id, index: activeItemOnPage });
    return () => setFocusedCountItem(null);
  }, [activeItemOnPage, measurement.id]);
  useLayoutEffect(() => {
    const index = renameFocusIndexRef.current;
    if (renamingItem !== null || index === null) return;
    renameFocusIndexRef.current = null;
    itemsListRef.current
      ?.querySelector<HTMLElement>(`[data-count-item-rename="${index}"]`)
      ?.focus({ preventScroll: true });
  }, [renamingItem]);
  function finishRenaming(index: number) {
    renameFocusIndexRef.current = index;
    setRenamingItem(null);
  }
  function changeItemPage(next: number) {
    setItemPage(next);
    if (itemsListRef.current) itemsListRef.current.scrollTop = 0;
  }

  const canReassignScale =
    Boolean(onAssignCalibration) &&
    measurement.type !== "count" &&
    page.calibrations.length >= 2 &&
    !assignmentDisabled;
  const hasGeometryBlock =
    Boolean(geometry.line) ||
    Boolean(geometry.boundsMm) ||
    geometry.segments.length > 0 ||
    (measurement.type === "cloud" && !unmeasuredCloud);
  const currentStylePatch: MeasurementStylePatch = {
    ...(hasCustomColor ? { color: measurement.color } : { color: null }),
    ...(isClosed
      ? hasCustomOpacity
        ? { fillOpacity: measurement.fillOpacity }
        : { fillOpacity: null }
      : {}),
    ...(hasCustomStrokeStyle ? { strokeStyle: measurement.strokeStyle } : { strokeStyle: null }),
  };

  return (
    <section className={styles.details} aria-label={`Details for ${measurement.name}`}>
      <header className={styles.header}>
        <IconButton
          icon={<ArrowLeftIcon />}
          aria-label={`Back to ${workspaceModuleLabel(returnModule).toLowerCase()}`}
          tooltip={`Back to ${workspaceModuleLabel(returnModule).toLowerCase()}`}
          data-measurement-details-back
          onClick={() => {
            flushNoteNow();
            onBack();
          }}
        />
        <div className={styles.headerIdentity}>
          <span className={styles.headerGlyph} aria-hidden="true">
            <ToolIcon name={measurement.type} />
          </span>
          <span
            className={styles.headerColorDot}
            style={{ backgroundColor: resolvedColor }}
            aria-hidden="true"
          />
          <h2 className={styles.name} title={measurement.name}>
            {measurement.name}
          </h2>
        </div>
        <div className={styles.headerActions}>
          {onLocate && (
            <IconButton
              icon={<LocateIcon />}
              aria-label={`Locate ${measurement.name} on plan`}
              tooltip="Locate on plan"
              onClick={() => onLocate()}
            />
          )}
          {onToggleVisibility && (
            <IconButton
              icon={<VisibilityIcon state={measurement.visible ? "visible" : "hidden"} />}
              aria-label={`${measurement.visible ? "Hide" : "Show"} ${measurement.name}`}
              tooltip={measurement.visible ? "Hide measurement" : "Show measurement"}
              pressed={!measurement.visible}
              onClick={onToggleVisibility}
            />
          )}
        </div>
      </header>

      <div className={styles.scrollArea}>
        {/* Block 1 — Summary + proportional Gross/Cutouts/Net bar + mini-silhouette */}
        <section className={styles.block} aria-label="Measurement summary" data-measurement-summary>
          <div className={styles.blockHeader}>
            <div className={styles.blockTitleGroup}>
              <h3>Summary</h3>
              {copied && (
                <span className={styles.copyStatus} role="status">
                  Copied
                </span>
              )}
            </div>
            <div className={styles.blockActions}>
              {!unmeasuredCloud && copyValueText && (
                <IconButton
                  icon={<CopyIcon />}
                  aria-label="Copy primary value"
                  tooltip="Copy value"
                  onClick={() => copyText(copyValueText)}
                />
              )}
            </div>
          </div>
          {unmeasuredCloud ? (
            <div className={styles.summaryRows}>
              <div className={styles.summaryRow}>
                <span className={styles.summaryLabel}>Markup</span>
                <span className={styles.summarySubtle}>Not measured</span>
              </div>
            </div>
          ) : scaleUnavailable ? (
            <div className={styles.summaryRows}>
              <div className={styles.summaryRow}>
                <span className={styles.summaryLabel}>Status</span>
                <span className={`${styles.summarySubtle} ${styles.propTextWarning}`}>
                  Scale unavailable
                </span>
              </div>
            </div>
          ) : (
            <div className={styles.summaryRows}>
              {measurement.type === "count" && (
                <>
                  <div className={styles.summaryRow}>
                    <span className={styles.summaryLabel}>Count</span>
                    <span className={styles.summaryPrimary}>{copyValueText}</span>
                  </div>
                  <div className={styles.summaryRow}>
                    <span className={styles.summaryLabel}>Labels</span>
                    <span className={styles.summarySubtle}>
                      {countNamed} named · {countUnnamed} unnamed
                    </span>
                  </div>
                </>
              )}
              {formattedArea && (
                <div className={styles.summaryRow}>
                  <span className={styles.summaryLabel}>
                    {geometry.cutoutSummary ? "Net area" : "Area"}
                  </span>
                  <span className={styles.summaryPrimary}>{formattedArea}</span>
                </div>
              )}
              {formattedLength && (
                <div className={styles.summaryRow}>
                  <span className={styles.summaryLabel}>Length</span>
                  <span className={styles.summaryPrimary}>{formattedLength}</span>
                </div>
              )}
              {formattedPerimeter && (
                <div className={styles.summaryRow}>
                  <span className={styles.summaryLabel}>Perimeter</span>
                  <span className={styles.summarySecondary}>{formattedPerimeter}</span>
                </div>
              )}
              {geometry.cutoutSummary && (
                <div className={styles.ratioWrap}>
                  <div className={styles.ratioLabels}>
                    <span>
                      Gross{" "}
                      {formatAreaValue(
                        geometry.cutoutSummary.grossAreaMm2,
                        displayUnit,
                        areaDisplay,
                        measurementDecimalPlaces,
                      )}
                    </span>
                    <span>
                      −
                      {formatAreaValue(
                        geometry.cutoutSummary.cutoutAreaMm2,
                        displayUnit,
                        areaDisplay,
                        measurementDecimalPlaces,
                      )}{" "}
                      ({geometry.cutoutSummary.cutoutPercent.toFixed(1)}%)
                    </span>
                  </div>
                  <div className={styles.ratioTrack} aria-hidden="true">
                    <span
                      className={styles.ratioNet}
                      style={{ width: `${Math.max(0, 100 - geometry.cutoutSummary.cutoutPercent)}%` }}
                    />
                    <span
                      className={styles.ratioCut}
                      style={{ width: `${geometry.cutoutSummary.cutoutPercent}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
          <div className={styles.silhouetteWrap}>
            <MeasurementSilhouette
              measurement={measurement}
              color={resolvedColor}
              fillOpacity={displayOpacity}
              strokeStyle={resolvedStrokeStyle}
              caption={silhouetteCaption}
            />
          </div>
        </section>

        {/* Block 2 — Properties (grid max-content | 1fr, fixed-height Reset buttons) */}
        <section className={styles.block} aria-label="Properties section">
          <div className={styles.blockHeader}>
            <h3>Properties</h3>
          </div>
          <dl className={styles.properties} aria-label="Measurement properties">
            <div className={styles.propRow}>
              <dt>Type</dt>
              <dd>
                <span className={styles.propTextValue}>{typeLabel}</span>
              </dd>
            </div>
            <div className={styles.propRow}>
              <dt>Page</dt>
              <dd>
                <span className={styles.propTextValue}>{pageLabelText}</span>
              </dd>
            </div>
            {measurement.type !== "count" && (calibration || measurement.type !== "cloud") && (
              <div className={styles.propRow}>
                <dt>Mode</dt>
                <dd>
                  <span
                    className={[
                      styles.propTextValue,
                      !scaleMetadata ? styles.propTextWarning : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {scaleMetadata?.modeLabel ?? "Unavailable"}
                  </span>
                </dd>
              </div>
            )}
            {measurement.type !== "count" && (
              <div className={styles.propRow}>
                <dt>Scale</dt>
                <dd title={calibration ? scaleLabel : undefined}>
                  {canReassignScale && onAssignCalibration ? (
                    <Select<string>
                      label="Scale"
                      className={styles.propSelect}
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
                      className={styles.propTextValue}
                      title={calibration ? scaleLabel : undefined}
                    >
                      {scaleLabel}
                    </span>
                  )}
                </dd>
              </div>
            )}
            {onChangeColor && (
              <div className={styles.propRow}>
                <dt>Color</dt>
                <dd>
                  <Popover
                    role="dialog"
                    aria-label={`Color for ${measurement.name}`}
                    placement="bottom-end"
                    onOpenChange={(open) => {
                      if (!open) setMeasurementColorPreview(null);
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
                          style={{ backgroundColor: resolvedColor }}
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
                      footer={
                        onApplyStyleBulk ? (
                          <div className={styles.applyBulkRow}>
                            <span className={styles.applyBulkLabel}>Apply style to</span>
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
                                onClick={() =>
                                  onApplyStyleBulk("classification", currentStylePatch)
                                }
                              >
                                Same class
                              </Button>
                            )}
                          </div>
                        ) : undefined
                      }
                    />
                  </Popover>
                  <span className={styles.propIconAction}>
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
              <div className={styles.propRow}>
                <dt>Fill opacity</dt>
                <dd>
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
                  <span className={styles.propIconAction}>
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
              <div className={styles.propRow}>
                <dt>Stroke style</dt>
                <dd>
                  <Select<MeasurementStrokeStyle>
                    label="Stroke style"
                    className={styles.propSelect}
                    value={resolvedStrokeStyle}
                    disabled={assignmentDisabled}
                    options={MEASUREMENT_STROKE_STYLES.map((style) => ({
                      value: style,
                      label: strokeStyleLabel(style),
                    }))}
                    onChange={(nextStyle) => onChangeStrokeStyle(nextStyle)}
                  />
                  <span className={styles.propIconAction}>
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
            {onResetLabelPosition && (
              <div className={styles.propRow}>
                <dt>Label</dt>
                <dd>
                  <span
                    className={[
                      styles.propTextValue,
                      !measurement.labelOffset ? styles.propTextMuted : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {measurement.labelOffset ? "Moved" : "Auto"}
                  </span>
                  <span className={styles.propIconAction}>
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

        {/* Block 3 — Geometry & Derived / cost */}
        {hasGeometryBlock && (
          <section className={styles.block} aria-label="Geometry">
            <div className={styles.blockHeader}>
              <h3>Geometry</h3>
            </div>
            <dl className={styles.metricRows}>
              {geometry.line && (
                <>
                  <div className={styles.metricRow}>
                    <dt>ΔX</dt>
                    <dd>
                      {formatLinearValue(geometry.line.dxMm, displayUnit, measurementDecimalPlaces)}
                    </dd>
                  </div>
                  <div className={styles.metricRow}>
                    <dt>ΔY</dt>
                    <dd>
                      {formatLinearValue(geometry.line.dyMm, displayUnit, measurementDecimalPlaces)}
                    </dd>
                  </div>
                  <div className={styles.metricRow}>
                    <dt>Angle</dt>
                    <dd>{geometry.line.angleDeg.toFixed(1)}°</dd>
                  </div>
                </>
              )}
              {(measurement.type === "rectangle" || measurement.type === "ellipse") &&
                geometry.boundsMm && (
                  <div className={styles.metricRow}>
                    <dt>{measurement.type === "ellipse" ? "Axes a × b" : "Width × Height"}</dt>
                    <dd>
                      {formatLinearValue(
                        geometry.boundsMm.widthMm,
                        displayUnit,
                        measurementDecimalPlaces,
                      )}{" "}
                      ×{" "}
                      {formatLinearValue(
                        geometry.boundsMm.heightMm,
                        displayUnit,
                        measurementDecimalPlaces,
                      )}
                    </dd>
                  </div>
                )}
              {(measurement.type === "polygon" || measurement.type === "cloud") && (
                <>
                  <div className={styles.metricRow}>
                    <dt>Vertices</dt>
                    <dd>{measurement.points.length}</dd>
                  </div>
                  {geometry.boundsMm && (
                    <div className={styles.metricRow}>
                      <dt>Bounding box</dt>
                      <dd>
                        {formatLinearValue(
                          geometry.boundsMm.widthMm,
                          displayUnit,
                          measurementDecimalPlaces,
                        )}{" "}
                        ×{" "}
                        {formatLinearValue(
                          geometry.boundsMm.heightMm,
                          displayUnit,
                          measurementDecimalPlaces,
                        )}
                      </dd>
                    </div>
                  )}
                </>
              )}
              {geometry.cutoutSummary && (
                <>
                  <div className={styles.metricRow}>
                    <dt>Outer perimeter</dt>
                    <dd>
                      {formatLinearValue(
                        geometry.cutoutSummary.outerPerimeterMm,
                        displayUnit,
                        measurementDecimalPlaces,
                      )}
                    </dd>
                  </div>
                  <div className={styles.metricRow}>
                    <dt>Cutouts perimeter</dt>
                    <dd>
                      {formatLinearValue(
                        geometry.cutoutSummary.cutoutsPerimeterMm,
                        displayUnit,
                        measurementDecimalPlaces,
                      )}
                    </dd>
                  </div>
                </>
              )}
              {measurement.type === "polyline" && geometry.segments.length > 0 && (
                <>
                  <div className={styles.metricRow}>
                    <dt>Segments</dt>
                    <dd>{geometry.segments.length}</dd>
                  </div>
                  {geometry.longestMm !== undefined && (
                    <div className={styles.metricRow}>
                      <dt>Longest</dt>
                      <dd>
                        {formatLinearValue(
                          geometry.longestMm,
                          displayUnit,
                          measurementDecimalPlaces,
                        )}
                      </dd>
                    </div>
                  )}
                  {geometry.shortestMm !== undefined && (
                    <div className={styles.metricRow}>
                      <dt>Shortest</dt>
                      <dd>
                        {formatLinearValue(
                          geometry.shortestMm,
                          displayUnit,
                          measurementDecimalPlaces,
                        )}
                      </dd>
                    </div>
                  )}
                  {geometry.averageMm !== undefined && (
                    <div className={styles.metricRow}>
                      <dt>Average</dt>
                      <dd>
                        {formatLinearValue(
                          geometry.averageMm,
                          displayUnit,
                          measurementDecimalPlaces,
                        )}
                      </dd>
                    </div>
                  )}
                </>
              )}
            </dl>
            {measurement.type === "cloud" && !unmeasuredCloud && (
              <p className={styles.approxNote}>
                Approximate: straight edges between cloud corners (scallops ignored).
              </p>
            )}
            {(measurement.type === "polyline" || measurement.type === "polygon") &&
              geometry.segments.length > 0 && (
                <div className={styles.segmentsWrap}>
                  <button
                    type="button"
                    className={styles.segmentsToggle}
                    aria-expanded={segmentsOpen}
                    onClick={() => setSegmentsOpen((open) => !open)}
                  >
                    <span>Segments ({geometry.segments.length})</span>
                    <ChevronDownIcon />
                  </button>
                  {segmentsOpen && (
                    <ul className={styles.segmentsList} aria-label="Segments">
                      {geometry.segments.map((segment) => (
                        <li
                          key={segment.index}
                          className={styles.segmentRow}
                          onPointerEnter={() =>
                            setHoveredSegment({
                              measurementId: measurement.id,
                              index: segment.index,
                            })
                          }
                          onPointerLeave={() => setHoveredSegment(null)}
                        >
                          <span className={styles.segmentIndex}>S{segment.index + 1}</span>
                          <span className={styles.segmentDelta}>
                            {formatLinearValue(segment.dxMm, displayUnit, measurementDecimalPlaces)}{" "}
                            /{" "}
                            {formatLinearValue(segment.dyMm, displayUnit, measurementDecimalPlaces)}
                          </span>
                          <span className={styles.segmentLength}>
                            {formatLinearValue(
                              segment.lengthMm,
                              displayUnit,
                              measurementDecimalPlaces,
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
          </section>
        )}

        {derivedEntries.length > 0 && (
          <section className={styles.block} aria-label="Derived and cost">
            <div className={styles.blockHeader}>
              <h3>Derived &amp; cost</h3>
            </div>
            <div>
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
                  <div className={styles.derivedGrid}>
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

        {/* Block 4a — Cutouts (area measurements) */}
        {isAreaMeasurement(measurement) &&
          (onStartPolygonCutout || measurement.cutouts?.length) && (
            <section className={styles.block} aria-label="Area cutouts">
              <div className={styles.blockHeader}>
                <div className={styles.blockTitleGroup}>
                  <h3>Cutouts</h3>
                  {geometry.cutoutSummary && (
                    <span className={styles.blockMeta}>
                      {measurement.cutouts?.length ?? 0} · −
                      {formatAreaValue(
                        geometry.cutoutSummary.cutoutAreaMm2,
                        displayUnit,
                        areaDisplay,
                        measurementDecimalPlaces,
                      )}
                    </span>
                  )}
                </div>
                <div className={styles.blockActions}>
                  {onStartPolygonCutout && (
                    <AnchoredMenu
                      trigger={<PlusIcon />}
                      triggerProps={{
                        className: styles.menuIconButton,
                        "aria-label": "Subtract area",
                        disabled: assignmentDisabled || Boolean(polygonCutoutDisabledReason),
                        title: polygonCutoutDisabledReason,
                      }}
                      tooltip="Subtract area"
                      label="Choose cutout shape"
                      placement="bottom-end"
                      items={CUTOUT_SHAPES.map(({ type, label }) => ({
                        id: type,
                        label,
                        onSelect: () => onStartPolygonCutout(type),
                      }))}
                    />
                  )}
                </div>
              </div>
              {measurement.cutouts?.length ? (
                <ul className={styles.itemsList} aria-label={`Cutouts in ${measurement.name}`}>
                  {measurement.cutouts.map((cutout, index) => {
                    const holeArea = calibration
                      ? formatAreaValue(
                          cutoutResultsMm(cutout, calibration).areaMm2,
                          displayUnit,
                          areaDisplay,
                          measurementDecimalPlaces,
                        )
                      : null;
                    const shapeLabel = measurementPathSpecs[cutout.type].label;
                    return (
                      <li
                        className={styles.itemRow}
                        key={index}
                        onPointerEnter={() =>
                          setHoveredCutout({ measurementId: measurement.id, index })
                        }
                        onPointerLeave={() => setHoveredCutout(null)}
                        onFocus={() => setHoveredCutout({ measurementId: measurement.id, index })}
                        onBlur={(event) => {
                          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                            setHoveredCutout(null);
                          }
                        }}
                      >
                        <span className={styles.itemGlyph} aria-hidden="true">
                          <ToolIcon name={cutout.type} />
                        </span>
                        <span className={styles.itemName}>
                          Cutout {index + 1} · {shapeLabel}
                        </span>
                        {holeArea && <span className={styles.itemValue}>−{holeArea}</span>}
                        {onRemovePolygonCutout && (
                          <div className={styles.itemActions}>
                            <IconButton
                              quiet
                              icon={<TrashIcon />}
                              aria-label={`Remove cutout ${index + 1}`}
                              tooltip={`Remove cutout ${index + 1}`}
                              tooltipPosition="left"
                              tone="danger"
                              disabled={assignmentDisabled}
                              onClick={() => onRemovePolygonCutout(index)}
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={styles.emptyCutouts}>No cutouts</p>
              )}
            </section>
          )}

        {/* Block 4b — Items (count measurements) */}
        {measurement.type === "count" && onRemoveCountItem && (
          <section className={styles.block} aria-label="Count items">
            <div className={styles.blockHeader}>
              <div className={styles.blockTitleGroup}>
                <h3>Items</h3>
                <span className={styles.blockMeta}>
                  {countNamed > 0
                    ? `${countNamed} / ${measurement.points.length} named`
                    : `${measurement.points.length}`}
                </span>
              </div>
              <div className={styles.blockActions}>
                {measurement.points.length > 10 && (
                  <IconButton
                    icon={<SearchIcon />}
                    aria-label="Search items"
                    tooltip="Search items"
                    pressed={itemSearchOpen}
                    onClick={() => {
                      setItemSearchOpen((open) => {
                        if (open) setItemQuery("");
                        return !open;
                      });
                    }}
                  />
                )}
                <AnchoredMenu
                  trigger={<MoreActionsIcon />}
                  triggerProps={{
                    className: styles.menuIconButton,
                    "aria-label": "Item actions",
                  }}
                  tooltip="Item actions"
                  label="Count item actions"
                  placement="bottom-end"
                  items={[
                    ...(onRenameCountItems
                      ? [
                          {
                            id: "rename-sequence",
                            label: "Rename sequence…",
                            disabled: assignmentDisabled,
                            onSelect: () => setBatchRenameOpen(true),
                          },
                        ]
                      : []),
                    {
                      id: "copy-list",
                      label: "Copy list",
                      onSelect: () => {
                        const text = measurement.points
                          .map((_, index) => `#${index + 1} ${countItemLabel(measurement, index)}`)
                          .join("\n");
                        copyText(text);
                      },
                    },
                  ]}
                />
                {onAddCountItems && (
                  <IconButton
                    icon={<PlusIcon />}
                    aria-label="Add items"
                    tooltip="Add items"
                    disabled={assignmentDisabled || Boolean(addCountItemsDisabledReason)}
                    disabledReason={addCountItemsDisabledReason}
                    onClick={onAddCountItems}
                  />
                )}
              </div>
            </div>

            {itemSearchOpen && (
              <div className={styles.inlineToolbar}>
                <Input
                  type="search"
                  aria-label="Filter count items"
                  placeholder="Search items…"
                  value={itemQuery}
                  leading={<SearchIcon />}
                  onClear={() => setItemQuery("")}
                  onChange={(event) => {
                    setItemQuery(event.target.value);
                    setItemPage(0);
                  }}
                />
              </div>
            )}

            {batchRenameOpen && onRenameCountItems && (
              <form
                className={styles.batchForm}
                aria-label="Rename items in sequence"
                onSubmit={(event) => {
                  event.preventDefault();
                  const startNum = Math.max(0, Math.trunc(Number(batchStart) || 1));
                  const names = measurement.points.map(
                    (_, index) => `${batchPrefix}${startNum + index}`,
                  );
                  onRenameCountItems(names);
                  setBatchRenameOpen(false);
                }}
              >
                <div className={styles.batchInputs}>
                  <Input
                    aria-label="Sequence prefix"
                    placeholder="Prefix (e.g. Door )"
                    value={batchPrefix}
                    onChange={(event) => setBatchPrefix(event.target.value)}
                  />
                  <Input
                    type="number"
                    aria-label="Start number"
                    min={0}
                    value={batchStart}
                    onChange={(event) => setBatchStart(event.target.value)}
                  />
                </div>
                <div className={styles.batchActions}>
                  <Button
                    size="compact"
                    variant="ghost"
                    onClick={() => setBatchRenameOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="compact" variant="primary">
                    Apply
                  </Button>
                </div>
              </form>
            )}

            <ul
              ref={itemsListRef}
              className={styles.itemsList}
              aria-label={`Items in ${measurement.name}`}
            >
              {filteredItemIndices
                .slice(itemsStart, itemsStart + COUNT_ITEMS_PER_PAGE)
                .map((index) => (
                  <li
                    className={styles.itemRow}
                    key={index}
                    data-active={activeItem === index ? "true" : undefined}
                    data-selected={selectedItemIndex === index ? "true" : undefined}
                    data-renaming={renamingItem === index ? "true" : undefined}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest("button, input")) return;
                      setSelectedCountItem({ measurementId: measurement.id, index });
                    }}
                    onDoubleClick={(event) => {
                      if ((event.target as HTMLElement).closest("button, input")) return;
                      onLocate?.(index);
                    }}
                    onPointerEnter={() => setHoveredItem(index)}
                    onPointerLeave={() => setHoveredItem(null)}
                    onFocus={() => setFocusedItem(index)}
                    onBlur={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                        setFocusedItem(null);
                      }
                    }}
                  >
                    <span className={styles.itemIndex}>#{index + 1}</span>
                    {renamingItem === index && onRenameCountItem ? (
                      <CountItemNameEditor
                        index={index}
                        name={countItemName(measurement, index)}
                        onCommit={(name) => {
                          onRenameCountItem(index, name);
                          finishRenaming(index);
                        }}
                        onCancel={() => finishRenaming(index)}
                      />
                    ) : (
                      <span
                        className={styles.itemName}
                        data-named={countItemName(measurement, index) ? "true" : undefined}
                      >
                        {countItemLabel(measurement, index)}
                      </span>
                    )}
                    <div className={styles.itemActions}>
                      {onRenameCountItem && (
                        <IconButton
                          quiet
                          icon={<PencilIcon />}
                          aria-label={`Rename item ${index + 1}`}
                          tooltip={`Rename item ${index + 1}`}
                          tooltipPosition="left"
                          disabled={assignmentDisabled}
                          data-count-item-rename={index}
                          onClick={() => setRenamingItem(index)}
                        />
                      )}
                      {onMoveCountItem && (
                        <AnchoredMenu
                          trigger={<MoveToIcon />}
                          triggerProps={{
                            className: styles.itemMove,
                            "aria-label": `Move item ${index + 1} to another count`,
                            disabled: assignmentDisabled || otherCounts.length === 0,
                            title:
                              otherCounts.length === 0
                                ? "Create another count on this page first"
                                : undefined,
                          }}
                          tooltip={otherCounts.length === 0 ? undefined : "Move to…"}
                          tooltipPosition="left"
                          label={`Move item ${index + 1} to count`}
                          placement="bottom-end"
                          items={() =>
                            otherCounts.map((count) => ({
                              id: count.id,
                              label: `${count.name}${count.visible ? "" : " (hidden)"}`,
                              onSelect: () => onMoveCountItem(index, count.id),
                            }))
                          }
                        />
                      )}
                      <IconButton
                        quiet
                        aria-label={`Delete item ${index + 1}`}
                        tooltip={`Delete item ${index + 1}`}
                        tooltipPosition="left"
                        tone="danger"
                        disabled={assignmentDisabled}
                        data-count-item-index={index}
                        data-count-item-remove
                        onClick={(event) => {
                          if (measurement.points.length === 1) {
                            onDelete();
                            return;
                          }
                          const list = event.currentTarget.closest("ul");
                          onRemoveCountItem(index);
                          window.requestAnimationFrame(() => {
                            const buttons = Array.from(
                              list?.querySelectorAll<HTMLButtonElement>(
                                "[data-count-item-remove]",
                              ) ?? [],
                            );
                            const nearest = buttons.find(
                              (button) =>
                                Number(button.dataset.countItemIndex) ===
                                Math.min(index, measurement.points.length - 2),
                            );
                            (nearest ?? buttons.at(-1))?.focus({ preventScroll: true });
                          });
                        }}
                        icon={<TrashIcon />}
                      />
                    </div>
                  </li>
                ))}
            </ul>
            {filteredItemIndices.length > COUNT_ITEMS_PER_PAGE && (
              <nav className={styles.itemsPagination} aria-label="Count items pagination">
                <IconButton
                  icon={<ChevronLeftIcon />}
                  aria-label="Previous items"
                  tooltip="Previous items"
                  disabled={visibleItemPage === 0}
                  onClick={() => changeItemPage(visibleItemPage - 1)}
                />
                <span role="status">
                  {itemsStart + 1}–
                  {Math.min(itemsStart + COUNT_ITEMS_PER_PAGE, filteredItemIndices.length)} of{" "}
                  {filteredItemIndices.length}
                </span>
                <IconButton
                  icon={<ChevronRightIcon />}
                  aria-label="Next items"
                  tooltip="Next items"
                  disabled={visibleItemPage === lastItemPage}
                  onClick={() => changeItemPage(visibleItemPage + 1)}
                />
              </nav>
            )}
          </section>
        )}

        {/* Block 5 — Note with autosave AND embedded SaveIcon bottom-right */}
        <section className={styles.block} aria-label="Measurement note">
          <div className={styles.blockHeader}>
            <div className={styles.blockTitleGroup}>
              <h3>Note</h3>
              <span
                className={[
                  styles.blockMeta,
                  noteDirty ? styles.blockMetaWarning : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                role="status"
              >
                {noteDirty ? "Unsaved" : savedNote ? "Saved" : ""}
              </span>
            </div>
          </div>
          <div className={styles.noteBody}>
            <form
              id="measurement-note-form"
              className={styles.noteForm}
              onSubmit={(event) => {
                event.preventDefault();
                flushNoteNow();
              }}
            >
              <Textarea
                id="measurement-note"
                aria-label="Note"
                className={styles.noteTextarea}
                placeholder="Add a note…"
                value={note}
                rows={4}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setNote(nextValue);
                  if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current);
                  noteTimerRef.current = window.setTimeout(() => {
                    noteTimerRef.current = null;
                    if (nextValue.trim() !== latestNoteRef.current.savedNote) {
                      latestNoteRef.current.onSaveNote(nextValue);
                    }
                  }, NOTE_AUTOSAVE_DEBOUNCE_MS);
                }}
                onBlur={() => flushNoteNow()}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                    event.preventDefault();
                    flushNoteNow();
                  }
                }}
              />
              <span className={styles.noteSaveOverlay}>
                <IconButton
                  type="submit"
                  form="measurement-note-form"
                  tone="primary"
                  icon={<SaveIcon />}
                  aria-label="Save note"
                  tooltip={noteDirty ? "Save note (Cmd/Ctrl+Enter)" : "Saved"}
                  disabled={!noteDirty}
                />
              </span>
            </form>
          </div>
        </section>
      </div>
    </section>
  );
}
