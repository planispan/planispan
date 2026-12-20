import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppPreferences, useNumberFormatKey } from "../../utils/appPreferences";
import {
  AnchoredMenu,
  ArrowLeftIcon,
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  IconButton,
  Input,
  MoveToIcon,
  PencilIcon,
  PlusIcon,
  PropertiesIcon,
  SearchIcon,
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
import { formatAreaValue, formatLinearValue } from "../../utils/format";
import {
  cutoutResultsMm,
  isAreaMeasurement,
  measurementPathSpecs,
  measurementResultsMm,
} from "../../utils/geometry";
import {
  collectProjectColors,
  findAutoColorDimension,
  isHexColor,
  resolveMeasurementColor,
  resolveMeasurementColorSource,
  resolveMeasurementFillOpacity,
  resolveMeasurementStrokeStyle,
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
import { MeasurementPropertiesDialog } from "./MeasurementPropertiesDialog";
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
const NOTE_AUTOSAVE_DEBOUNCE_MS = 350;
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
  const [propertiesOpen, setPropertiesOpen] = useState(false);

  // ---- Bulletproof autosave-only Note ----
  const savedNote = measurement.note ?? "";
  const [note, setNote] = useState(savedNote);
  const [noteSource, setNoteSource] = useState({ id: measurement.id, note: savedNote });
  if (noteSource.id !== measurement.id || noteSource.note !== savedNote) {
    setNoteSource({ id: measurement.id, note: savedNote });
    setNote(savedNote);
  }
  const latestNoteRef = useRef({
    id: measurement.id,
    note,
    savedNote,
    onSaveNote,
  });
  const noteTimerRef = useRef<number | null>(null);
  const lastFlushedRef = useRef<{ id: string; text: string } | null>(null);

  useLayoutEffect(() => {
    latestNoteRef.current = { id: measurement.id, note, savedNote, onSaveNote };
    if (lastFlushedRef.current?.id === measurement.id && lastFlushedRef.current.text === savedNote) {
      lastFlushedRef.current = null;
    }
  });

  function flushNoteNow() {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    const current = latestNoteRef.current;
    const trimmed = current.note.trim();
    if (trimmed === current.savedNote) return;
    if (lastFlushedRef.current?.id === current.id && lastFlushedRef.current.text === trimmed) {
      return;
    }
    lastFlushedRef.current = { id: current.id, text: trimmed };
    current.onSaveNote(current.note);
  }

  useLayoutEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushNoteNow();
    };
    const handleBeforeUnload = () => {
      flushNoteNow();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      flushNoteNow();
    };
  }, [measurement.id]);

  const noteDirty = note.trim() !== savedNote;
  const noteStatusText = noteDirty ? "Saving…" : savedNote ? "Saved" : "";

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
  const resolvedStrokeStyle = resolveMeasurementStrokeStyle(measurement);
  const hasCustomStrokeStyle = measurement.strokeStyle !== undefined;
  const projectColors = useMemo(
    () => propertiesOpen ? collectProjectColors(pages ?? { [page.pageNumber]: page }, catalog) : [],
    [catalog, page, pages, propertiesOpen],
  );

  // Clear live previews and close Properties dialog when switching measurements or unmounting.
  const [prevMeasurementId, setPrevMeasurementId] = useState(measurement.id);
  if (prevMeasurementId !== measurement.id) {
    setPrevMeasurementId(measurement.id);
    setPropertiesOpen(false);
  }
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
  const scaleUnavailable = measurement.type !== "count" && !unmeasuredCloud && !calibration;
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

  const [copyStatus, setCopyStatus] = useState("");
  const copyTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);
  async function copyText(text: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy failed");
    }
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopyStatus(""), 1600);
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

  // Compact secondary stat strip inside the hero band.
  const heroStats: Array<{ label: string; value: string }> = [];
  if (measurement.type === "count") {
    heroStats.push(
      { label: "Named", value: String(countNamed) },
      { label: "Unnamed", value: String(countUnnamed) },
    );
  } else if (geometry.line) {
    heroStats.push(
      { label: "ΔX", value: formatLinearValue(geometry.line.dxMm, displayUnit, measurementDecimalPlaces) },
      { label: "ΔY", value: formatLinearValue(geometry.line.dyMm, displayUnit, measurementDecimalPlaces) },
      { label: "Angle", value: `${geometry.line.angleDeg.toFixed(1)}°` },
    );
  } else if (measurement.type === "polyline" && geometry.segments.length > 0) {
    heroStats.push({ label: "Segments", value: String(geometry.segments.length) });
    if (geometry.longestMm !== undefined) {
      heroStats.push({
        label: "Longest",
        value: formatLinearValue(geometry.longestMm, displayUnit, measurementDecimalPlaces),
      });
    }
    if (geometry.averageMm !== undefined) {
      heroStats.push({
        label: "Average",
        value: formatLinearValue(geometry.averageMm, displayUnit, measurementDecimalPlaces),
      });
    }
  } else if (!unmeasuredCloud && !scaleUnavailable) {
    if (formattedPerimeter) heroStats.push({ label: "Perimeter", value: formattedPerimeter });
    if (geometry.boundsMm) {
      heroStats.push({
        label: measurement.type === "ellipse" ? "Axes" : "Size",
        value: `${formatLinearValue(geometry.boundsMm.widthMm, displayUnit, measurementDecimalPlaces)} × ${formatLinearValue(geometry.boundsMm.heightMm, displayUnit, measurementDecimalPlaces)}`,
      });
    }
  }

  const heroPrimaryLabel = unmeasuredCloud
    ? "Markup"
    : scaleUnavailable
      ? "Status"
      : measurement.type === "count"
        ? "Count"
        : formattedArea
          ? geometry.cutoutSummary
            ? "Net area"
            : "Area"
          : "Length";

  const heroPrimaryValue = unmeasuredCloud
    ? "Not measured"
    : scaleUnavailable
      ? "Scale unavailable"
      : copyValueText;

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

  const selectedPos = selectedItemIndex >= 0 ? filteredItemIndices.indexOf(selectedItemIndex) : -1;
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

  const showItems = measurement.type === "count" && Boolean(onRemoveCountItem);
  const showSegments =
    (measurement.type === "polyline" ||
      (measurement.type === "polygon" && !measurement.cutouts?.length)) &&
    geometry.segments.length > 0;
  const showCutouts =
    !showSegments &&
    isAreaMeasurement(measurement) &&
    Boolean(onStartPolygonCutout || measurement.cutouts?.length);
  const cutoutActions = isAreaMeasurement(measurement) && onStartPolygonCutout && (
    <div className={styles.sectionActions}>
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
    </div>
  );
  const hasMiddleList = showCutouts || showItems || showSegments;
  const emptyCutouts = showCutouts && !measurement.cutouts?.length;

  return (
    <section className={styles.details} aria-label={`Details for ${measurement.name}`}>
      <header className={styles.header}>
        <IconButton
          quiet
          icon={<ArrowLeftIcon />}
          aria-label={`Back to ${workspaceModuleLabel(returnModule).toLowerCase()}`}
          tooltip={`Back to ${workspaceModuleLabel(returnModule).toLowerCase()}`}
          data-measurement-details-back
          onClick={() => {
            flushNoteNow();
            onBack();
          }}
        />
        <h2 className={styles.name} title={measurement.name}>
          {measurement.name}
        </h2>
        <div className={styles.headerActions}>
          {onLocate && (
            <IconButton
              quiet
              icon={<LocateIcon />}
              aria-label={`Locate ${measurement.name} on plan`}
              tooltip="Locate on plan"
              onClick={() => onLocate()}
            />
          )}
          {onToggleVisibility && (
            <IconButton
              quiet
              icon={<VisibilityIcon state={measurement.visible ? "visible" : "hidden"} />}
              aria-label={`${measurement.visible ? "Hide" : "Show"} ${measurement.name}`}
              tooltip={measurement.visible ? "Hide measurement" : "Show measurement"}
              pressed={!measurement.visible}
              onClick={onToggleVisibility}
            />
          )}
          <IconButton
            quiet
            icon={<PropertiesIcon />}
            aria-label={`Properties for ${measurement.name}`}
            tooltip="Properties"
            pressed={propertiesOpen}
            onClick={() => {
              flushNoteNow();
              setPropertiesOpen(true);
            }}
          />
        </div>
      </header>

      {/* Static Hero Band — primary readout + compact secondary stats + sleek mini-preview */}
      <section className={styles.hero} aria-label="Measurement summary" data-measurement-summary>
        <div className={styles.heroTop}>
          <div className={styles.heroPrimary}>
            <div className={styles.heroLabelRow}>
              <span
                className={[
                  styles.heroLabel,
                  scaleUnavailable ? styles.heroLabelWarning : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {heroPrimaryLabel}
              </span>
              {copyStatus && (
                <span className={styles.copyStatus} data-error={copyStatus === "Copy failed"} role="status">
                  {copyStatus}
                </span>
              )}
            </div>
            <div className={styles.heroValueRow}>
              <span
                title={heroPrimaryValue}
                className={[
                  styles.heroValue,
                  unmeasuredCloud ? styles.heroValueMuted : "",
                  scaleUnavailable ? styles.heroValueWarning : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {heroPrimaryValue}
              </span>
              {!unmeasuredCloud && !scaleUnavailable && copyValueText && (
                <span className={styles.copyButton}>
                  <IconButton
                    quiet
                    icon={<CopyIcon />}
                    aria-label="Copy primary value"
                    tooltip="Copy value"
                    onClick={() => copyText(copyValueText)}
                  />
                </span>
              )}
            </div>
          </div>
          <MeasurementSilhouette
            variant="compact"
            measurement={measurement}
            color={resolvedColor}
            fillOpacity={resolvedFillOpacity}
            strokeStyle={resolvedStrokeStyle}
          />
        </div>

        {heroStats.length > 0 && (
          <dl className={styles.statsStrip}>
            {heroStats.map((stat) => (
              <div key={stat.label} className={styles.statItem}>
                <dt>{stat.label}</dt>
                <dd title={stat.value}>{stat.value}</dd>
              </div>
            ))}
          </dl>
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
      </section>

      {/* Middle Flexible Zone — only the active list scrolls */}
      {hasMiddleList && (
        <div className={styles.middle} data-empty={emptyCutouts}>
          {showCutouts && (
            <>
              <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                  <h3>Cutouts</h3>
                  {geometry.cutoutSummary && (
                    <span className={styles.sectionMeta}>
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
                {cutoutActions}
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
                <p className={styles.emptyRow}>No cutouts</p>
              )}
            </>
          )}

          {showItems && onRemoveCountItem && (
            <>
              <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                  <h3>Items</h3>
                  <span className={styles.sectionMeta}>
                    {countNamed > 0
                      ? `${countNamed} / ${measurement.points.length} named`
                      : `${measurement.points.length}`}
                  </span>
                </div>
                <div className={styles.sectionActions}>
                  {measurement.points.length > 10 && (
                    <IconButton
                      quiet
                      icon={<SearchIcon />}
                      aria-label="Search items"
                      tooltip="Search items"
                      pressed={itemSearchOpen}
                      onClick={() => {
                        if (itemSearchOpen) setItemQuery("");
                        setItemSearchOpen(!itemSearchOpen);
                        setBatchRenameOpen(false);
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
                              onSelect: () => {
                                setItemQuery("");
                                setItemSearchOpen(false);
                                setBatchRenameOpen(true);
                              },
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
                      quiet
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
                    autoFocus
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
                    const startNum = Math.max(0, Math.trunc(Number(batchStart || "1")));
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
                    quiet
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
                    quiet
                    icon={<ChevronRightIcon />}
                    aria-label="Next items"
                    tooltip="Next items"
                    disabled={visibleItemPage === lastItemPage}
                    onClick={() => changeItemPage(visibleItemPage + 1)}
                  />
                </nav>
              )}
            </>
          )}

          {showSegments && (
            <>
              <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                  <h3>Segments</h3>
                  <span className={styles.sectionMeta}>{geometry.segments.length}</span>
                </div>
                {cutoutActions}
              </div>
              <ul className={styles.itemsList} aria-label="Segments">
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
                      {formatLinearValue(segment.dxMm, displayUnit, measurementDecimalPlaces)} /{" "}
                      {formatLinearValue(segment.dyMm, displayUnit, measurementDecimalPlaces)}
                    </span>
                    <span className={styles.segmentLength}>
                      {formatLinearValue(segment.lengthMm, displayUnit, measurementDecimalPlaces)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {/* Bottom Note section — autosave-only, zero dead rows */}
      <section
        className={[
          styles.noteSection,
          !hasMiddleList || emptyCutouts ? styles.noteSectionExpanded : "",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-label="Measurement note"
      >
        <div className={styles.noteHeader}>
          <h3>Note</h3>
          <span className={styles.noteStatus} role="status">
            {noteStatusText}
          </span>
        </div>
        <Textarea
          id="measurement-note"
          aria-label="Note"
          className={styles.noteTextarea}
          placeholder="Add a note…"
          value={note}
          rows={hasMiddleList ? 3 : 5}
          onChange={(event) => {
            const nextValue = event.target.value;
            setNote(nextValue);
            latestNoteRef.current = {
              id: measurement.id,
              note: nextValue,
              savedNote,
              onSaveNote,
            };
            if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current);
            noteTimerRef.current = window.setTimeout(() => {
              noteTimerRef.current = null;
              flushNoteNow();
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
      </section>

      <MeasurementPropertiesDialog
        open={propertiesOpen}
        onClose={() => setPropertiesOpen(false)}
        page={page}
        measurement={measurement}
        typeLabel={typeLabel}
        pageLabelText={pageLabelText}
        calibration={calibration}
        scaleLabel={scaleLabel}
        scaleModeLabel={scaleMetadata?.modeLabel ?? null}
        unmeasuredCloud={unmeasuredCloud}
        displayUnit={displayUnit}
        areaDisplay={areaDisplay}
        measurementDecimalPlaces={measurementDecimalPlaces}
        currency={currency}
        resolvedColor={resolvedColor}
        colorSource={colorSource}
        hasCustomColor={hasCustomColor}
        isClosed={isClosed}
        resolvedFillOpacity={resolvedFillOpacity}
        hasCustomOpacity={hasCustomOpacity}
        resolvedStrokeStyle={resolvedStrokeStyle}
        hasCustomStrokeStyle={hasCustomStrokeStyle}
        projectColors={projectColors}
        geometry={geometry}
        derivedEntries={derivedEntries}
        silhouetteCaption={silhouetteCaption}
        assignmentDisabled={assignmentDisabled}
        canReassignScale={canReassignScale}
        onAssignCalibration={onAssignCalibration}
        onChangeColor={onChangeColor}
        onChangeFillOpacity={onChangeFillOpacity}
        onChangeStrokeStyle={onChangeStrokeStyle}
        onApplyStyleBulk={onApplyStyleBulk}
        onResetLabelPosition={onResetLabelPosition}
        onDelete={onDelete}
      />
    </section>
  );
}
