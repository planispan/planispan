import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNumberFormatKey } from "../../utils/appPreferences";
import {
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExpandIcon,
  EyeIcon,
  IconButton,
  PropertiesIcon,
  Select,
} from "../../components/ui";
import type {
  AreaDisplay,
  ClassificationCatalog,
  ClassificationDimension,
  ClassificationValueRates,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  PageState,
} from "../../types/domain";
import { formatCost } from "../../utils/currencies";
import {
  formatAreaValue,
  formatLinearValue,
  formatVolumeValue,
  localizeNumberString,
} from "../../utils/format";
import {
  prepareMeasurementTotals,
  type MeasurementTotalGroup,
  type TotalQuantity,
  type TakeoffMeasurementSource,
  type TakeoffExclusionReason,
} from "./measurementTotals";
import { measurementPathSpecs } from "../../utils/geometry";
import { ToolIcon } from "../viewer/ToolIcon";
import styles from "./TakeoffWorkspace.module.css";

export interface TakeoffWorkspaceProps {
  pages: Readonly<Record<number, PageState>>;
  catalog: ClassificationCatalog;
  /** Derivation factors and unit prices per classification value; without them neither is shown. */
  classificationRates?: readonly ClassificationValueRates[];
  /** The project's currency, shown with every cost. */
  currency?: string | null;
  displayUnit: MeasurementDisplayUnit;
  decimalPlaces: MeasurementDecimalPlaces;
  areaDisplay: AreaDisplay;
  /** Whether revision clouds count towards the totals (a project setting). */
  measureClouds?: boolean;
  pageLabelOverrides: Readonly<Record<number, string>>;
  sourcePageLabels: readonly string[] | null;
  onOpenMeasurement?: (pageNumber: number, measurementId: string) => void;
  onOpenStudio?: (
    tab?: "takeoff" | "classifications" | "templates",
    dimensionId?: string | null,
  ) => void;
  navigationBlocked?: boolean;
  reviewExcludedRequest?: number;
}

interface QuantityFormats {
  displayUnit: MeasurementDisplayUnit;
  decimalPlaces: MeasurementDecimalPlaces;
  areaDisplay: AreaDisplay;
  currency: string | null;
}

interface QuantityRow {
  label: string;
  quantity: TotalQuantity;
  format: (value: number) => string;
}

function totalRows(group: MeasurementTotalGroup, formats: QuantityFormats): QuantityRow[] {
  const { displayUnit, decimalPlaces, areaDisplay, currency } = formats;
  const linear = (value: number) => formatLinearValue(value, displayUnit, decimalPlaces);
  const area = (value: number) => formatAreaValue(value, displayUnit, areaDisplay, decimalPlaces);
  const rows: QuantityRow[] = [
    { label: "Cost", quantity: group.cost, format: (value) => formatCost(value, currency) },
    { label: "Area", quantity: group.area, format: area },
    { label: "Length", quantity: group.length, format: linear },
    { label: "Perimeter", quantity: group.perimeter, format: linear },
    {
      label: "Count",
      quantity: group.count,
      format: (value) => localizeNumberString(String(value)),
    },
    { label: "Derived area", quantity: group.derivedArea, format: area },
    {
      label: "Derived volume",
      quantity: group.derivedVolume,
      format: (value) => formatVolumeValue(value, displayUnit, decimalPlaces),
    },
  ];
  return rows.filter((row) => row.quantity.kind !== "absent");
}

const quantityText = (quantity: TotalQuantity, format: (value: number) => string) =>
  quantity.kind === "value" ? format(quantity.value) : "Not calculable";

/** A two-column grid. Cost, and a cell left alone on its line, take the whole width. */
function Totals({ rows }: { rows: readonly QuantityRow[] }) {
  if (rows.length === 0) return null;
  const paired = rows.filter((row) => row.label !== "Cost");
  const alone = paired.length % 2 ? paired[paired.length - 1] : undefined;
  return (
    <dl className={styles.totals}>
      {rows.map((row) => (
        <div
          key={row.label}
          className={styles.total}
          data-wide={row.label === "Cost" || row === alone || undefined}
        >
          <dt>{row.label}</dt>
          <dd data-unavailable={row.quantity.kind === "unavailable" || undefined}>
            {quantityText(row.quantity, row.format)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const breakdownMetrics = ["area", "length", "count"] as const;
const breakdownLimit = 6;

interface BreakdownRow {
  key: string;
  label: string;
  color: string | undefined;
  unclassified: boolean;
  quantity: TotalQuantity;
  share: number;
}

function breakdownRows(
  groups: readonly MeasurementTotalGroup[],
  dimension: ClassificationDimension,
  metric: (typeof breakdownMetrics)[number],
): BreakdownRow[] {
  // Group keys end in the encoded value ID (see createMeasurementGroups).
  const colors = new Map(
    dimension.values.map((value) => [encodeURIComponent(value.id), value.color]),
  );
  const amount = (quantity: TotalQuantity) => (quantity.kind === "value" ? quantity.value : 0);
  const present = groups.filter((group) => {
    const quantity = group[metric];
    return quantity.kind === "unavailable" || amount(quantity) > 0;
  });
  const sum = present.reduce((total, group) => total + amount(group[metric]), 0);
  return present
    .map((group) => ({
      key: group.key,
      label: group.label,
      color: colors.get(group.key.split(":value:")[1] ?? "") ?? undefined,
      unclassified: group.key.endsWith(":unclassified"),
      quantity: group[metric],
      share: sum > 0 ? amount(group[metric]) / sum : 0,
    }))
    .sort(
      (left, right) =>
        Number(left.unclassified) - Number(right.unclassified) ||
        amount(right.quantity) - amount(left.quantity),
    );
}

export const TakeoffWorkspace = memo(function TakeoffWorkspace(props: TakeoffWorkspaceProps) {
  const currency = props.currency ?? null;
  const formats: QuantityFormats = {
    displayUnit: props.displayUnit,
    decimalPlaces: props.decimalPlaces,
    areaDisplay: props.areaDisplay,
    currency,
  };
  useNumberFormatKey();
  const excludedListId = useId();
  const request = props.reviewExcludedRequest ?? 0;
  const [inspection, setInspection] = useState({ request: 0, open: false });
  const inspectExcluded = inspection.request !== request || inspection.open;
  const excludedSection = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!request) return;
    // Wait for Export to restore focus to its trigger before focusing the first repair.
    const frame = window.requestAnimationFrame(() => {
      const section = excludedSection.current;
      const row = section?.querySelector<HTMLButtonElement>("li button:enabled");
      (row ?? section?.querySelector("button"))?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [request]);

  const totals = useMemo(
    () =>
      prepareMeasurementTotals({
        pages: props.pages,
        catalog: props.catalog,
        pageLabelOverrides: props.pageLabelOverrides,
        sourcePageLabels: props.sourcePageLabels,
        measureClouds: props.measureClouds,
        rates: props.classificationRates,
      }),
    [
      props.catalog,
      props.classificationRates,
      props.measureClouds,
      props.pageLabelOverrides,
      props.pages,
      props.sourcePageLabels,
    ],
  );
  const [chosenDimensionId, setChosenDimensionId] = useState<string | null>(null);
  const { overall, dimensions, dimension, metric, rows } = useMemo(() => {
    const overall = totals("overall");
    const group = overall.groups[0];
    const dimensions = props.catalog.dimensions.filter((candidate) => !candidate.archived);
    const dimension =
      dimensions.find((candidate) => candidate.id === chosenDimensionId) ?? dimensions[0];
    // One metric for every row: the first of area, length or count that the project has.
    const metric = group && breakdownMetrics.find((key) => group[key].kind !== "absent");
    const rows =
      dimension && metric
        ? breakdownRows(totals("classification", dimension.id).groups, dimension, metric)
        : [];
    return { overall, dimensions, dimension, metric, rows };
  }, [chosenDimensionId, props.catalog, totals]);
  const overallGroup = overall.groups[0];
  const projectRows = overallGroup ? totalRows(overallGroup, formats) : [];
  const metricFormats = {
    area: (value: number) =>
      formatAreaValue(value, props.displayUnit, props.areaDisplay, props.decimalPlaces),
    length: (value: number) => formatLinearValue(value, props.displayUnit, props.decimalPlaces),
    count: (value: number) => localizeNumberString(String(value)),
  };

  return (
    <section className={styles.workspace} aria-label="Takeoff workspace">
      <div className={styles.body}>
        <section className={styles.block} aria-label="Project totals">
          <header className={styles.blockHeader}>
            <h2 className={styles.blockTitle}>Totals</h2>
            {props.onOpenStudio && (
              <IconButton
                icon={<ExpandIcon />}
                className={styles.blockAction}
                aria-label="Open full workspace"
                tooltip="Open full workspace"
                onClick={() => props.onOpenStudio?.("takeoff", dimension?.id)}
              />
            )}
          </header>

          <Totals rows={projectRows} />

          {overall.measurementCount === 0 && (
            <div className={styles.emptyState}>
              <span className={styles.emptyMark} aria-hidden="true">
                Σ
              </span>
              <p className={styles.emptyTitle}>No measurements yet</p>
              <p className={styles.message}>Draw a measurement to start your takeoff.</p>
            </div>
          )}

          {overall.measurementCount > 0 && projectRows.length === 0 && (
            <p className={styles.bodyMessage}>No calculable quantities.</p>
          )}
        </section>

        {overall.excludedCount > 0 && (
          <section
            ref={excludedSection}
            className={styles.block}
            aria-label="Excluded measurements"
          >
            <div className={styles.notice}>
              <p role="status">{overall.excludedCount} excluded from totals</p>
              <IconButton
                icon={<EyeIcon />}
                aria-label="Inspect excluded measurements"
                tooltip="Inspect"
                aria-expanded={inspectExcluded}
                aria-controls={excludedListId}
                onClick={() => setInspection({ request, open: !inspectExcluded })}
              />
            </div>
            {inspectExcluded && overall.excludedMeasurements.length > 0 && (
              <>
                <SourceMeasurements
                  key={request}
                  id={excludedListId}
                  sources={overall.excludedMeasurements}
                  onOpen={props.onOpenMeasurement}
                  disabled={props.navigationBlocked}
                />
                {props.navigationBlocked && (
                  <p className={styles.bodyMessage}>
                    Finish or cancel the current edit to open a measurement.
                  </p>
                )}
              </>
            )}
          </section>
        )}

        {dimension ? (
          <section className={styles.block} aria-label="Breakdown">
            <header className={styles.blockHeader}>
              {dimensions.length > 1 ? (
                <div className={styles.dimensionSelect}>
                  <Select
                    label="Breakdown dimension"
                    value={dimension.id}
                    options={dimensions.map(({ id, name }) => ({ value: id, label: name }))}
                    onChange={setChosenDimensionId}
                  />
                </div>
              ) : (
                <h2 className={styles.dimensionTitle} title={dimension.name}>
                  {dimension.name}
                </h2>
              )}
              {props.onOpenStudio && (
                <IconButton
                  icon={<PropertiesIcon />}
                  className={styles.blockAction}
                  aria-label="Manage classifications"
                  tooltip="Manage classifications"
                  onClick={() => props.onOpenStudio?.("classifications", dimension.id)}
                />
              )}
            </header>
            {metric && rows.length > 0 && (
              <ul className={styles.breakdownList} aria-label={`${dimension.name} breakdown`}>
                {rows.slice(0, breakdownLimit).map((row) => {
                  const value = quantityText(row.quantity, metricFormats[metric]);
                  const fill = row.unclassified ? undefined : row.color;
                  return (
                    <li key={row.key}>
                      <button
                        type="button"
                        className={styles.breakdownRow}
                        data-unclassified={row.unclassified || undefined}
                        disabled={!props.onOpenStudio}
                        aria-label={`${row.label}: ${value}`}
                        onClick={() => props.onOpenStudio?.("takeoff", dimension.id)}
                      >
                        <span
                          className={styles.dot}
                          style={{ backgroundColor: fill }}
                          aria-hidden="true"
                        />
                        <span className={styles.breakdownName} title={row.label}>
                          {row.label}
                        </span>
                        <span
                          className={styles.breakdownValue}
                          data-unavailable={row.quantity.kind === "unavailable" || undefined}
                        >
                          {value}
                        </span>
                        <span className={styles.barTrack} aria-hidden="true">
                          <span
                            className={styles.barFill}
                            style={{ width: `${row.share * 100}%`, backgroundColor: fill }}
                          />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {rows.length > breakdownLimit && props.onOpenStudio && (
              <div className={styles.blockFooter}>
                <Button
                  size="compact"
                  variant="ghost"
                  onClick={() => props.onOpenStudio?.("takeoff", dimension.id)}
                >
                  {localizeNumberString(String(rows.length - breakdownLimit))} more
                </Button>
              </div>
            )}
          </section>
        ) : (
          overall.measurementCount > 0 &&
          props.onOpenStudio && (
            <div className={`${styles.block} ${styles.blockFooter}`}>
              <Button
                size="compact"
                variant="ghost"
                onClick={() => props.onOpenStudio?.("classifications")}
              >
                Add classifications
              </Button>
            </div>
          )
        )}
      </div>
    </section>
  );
});

const exclusionMessages: Record<TakeoffExclusionReason, string> = {
  "missing-scale": "Assigned scale is missing.",
  "invalid-geometry": "Measurement points are invalid.",
  "invalid-scale": "Assigned scale is invalid.",
  "nonfinite-result": "Result exceeds the supported numeric range.",
};

function SourceMeasurements({
  id,
  sources,
  onOpen,
  disabled,
}: {
  id: string;
  sources: readonly TakeoffMeasurementSource[];
  onOpen?: (pageNumber: number, measurementId: string) => void;
  disabled?: boolean;
}) {
  const pageSize = 50;
  const [page, setPage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(sources.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  if (currentPage !== page) setPage(currentPage);
  const start = currentPage * pageSize;
  return (
    <>
      <ul key={currentPage} id={id} className={styles.sourceList} aria-label="Source measurements">
        {sources
          .slice(start, start + pageSize)
          .map(({ measurement, pageNumber, pageLabel, exclusionReason }) => (
            <li key={`${pageNumber}:${measurement.id}`}>
              <button
                type="button"
                className={styles.sourceMeasurement}
                data-measurement-id={measurement.id}
                data-measurement-control="selection"
                disabled={disabled || !onOpen}
                aria-label={`Open ${measurement.name} on page ${pageNumber}`}
                onClick={() => onOpen?.(pageNumber, measurement.id)}
              >
                <span className={styles.sourceGlyph} aria-hidden="true">
                  <ToolIcon name={measurement.type} />
                </span>
                <span className={styles.sourceText}>
                  <span className={styles.sourceName}>{measurement.name}</span>
                  <span className={styles.sourceMeta}>
                    {measurementPathSpecs[measurement.type].label} · Page {pageNumber}
                    {pageLabel !== `Page ${pageNumber}` ? ` · ${pageLabel}` : ""}
                    {!measurement.visible ? " · Hidden" : ""}
                  </span>
                  {exclusionReason && (
                    <span className={styles.sourceReason}>
                      {exclusionMessages[exclusionReason]}
                    </span>
                  )}
                </span>
                <span className={styles.sourceArrow} aria-hidden="true">
                  <ChevronRightIcon />
                </span>
              </button>
            </li>
          ))}
      </ul>
      {sources.length > pageSize && (
        <nav className={styles.sourcePagination} aria-label="Source measurement pages">
          <IconButton
            icon={<ChevronLeftIcon />}
            aria-label="Previous source measurements"
            tooltip="Previous"
            aria-controls={id}
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          />
          <span role="status">
            {start + 1}–{Math.min(start + pageSize, sources.length)} of {sources.length}
          </span>
          <IconButton
            icon={<ChevronRightIcon />}
            aria-label="Next source measurements"
            tooltip="Next"
            aria-controls={id}
            disabled={currentPage === lastPage}
            onClick={() => setPage(currentPage + 1)}
          />
        </nav>
      )}
    </>
  );
}
