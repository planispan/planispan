import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { Dialog, Input, SearchIcon } from "../../components/ui";
import { eventToCombo } from "../../utils/shortcuts/bindings";
import { getShortcutSnapshot, useShortcutLabels } from "../../utils/shortcuts/store";
import { openSearchTarget, type SearchNavigation } from "./openSearchTarget";
import { getRecentResults, rememberResult } from "./recentResults";
import { searchEntries, type SearchEntry, type SearchKind } from "./searchIndex";
import { buildSearchEntries, measurementDetail, type SearchSources } from "./searchSources";
import styles from "./SearchDialog.module.css";

export { pageMeasurementEntries as prepareSearchOnPage } from "./searchSources";

const KIND_LABELS: Record<SearchKind, string> = {
  action: "Actions",
  measurement: "Measurements",
  page: "Pages",
  scale: "Scales",
  classification: "Classifications",
  markup: "Markups",
  project: "Projects",
  setting: "Settings",
  help: "Help",
};

/** Results of a kind listed before "Show all", so that one kind never hides the others. */
const GROUP_LIMIT = 5;
/** Rows drawn above and below the visible ones. */
const OVERSCAN = 6;
/** The row height until the list has been measured. */
const DEFAULT_ROW_HEIGHT = 32;

type Row =
  | { type: "heading"; key: string; label: string }
  | { type: "result"; key: string; entry: SearchEntry; option: number }
  | { type: "all"; key: string; kind: SearchKind; count: number; option: number };

type Option = Extract<Row, { option: number }>;

function buildRows(
  entries: readonly SearchEntry[],
  query: string,
  expanded: SearchKind | null,
): { rows: Row[]; options: number[]; found: number } {
  const rows: Row[] = [];
  // Position in `rows` of each row that can be chosen.
  const options: number[] = [];
  const add = (row: Row) => {
    if (row.type !== "heading") options.push(rows.length);
    rows.push(row);
  };
  const addResult = (entry: SearchEntry, group: string) =>
    add({ type: "result", key: `${group}/${entry.id}`, entry, option: options.length });
  if (!query.trim()) {
    const recent = getRecentResults();
    if (recent.length > 0) {
      const byId = new Map<string, SearchEntry>();
      for (const entry of entries) if (recent.includes(entry.id)) byId.set(entry.id, entry);
      if (byId.size > 0) {
        add({ type: "heading", key: "recent", label: "Recent" });
        for (const id of recent) if (byId.has(id)) addResult(byId.get(id)!, "recent");
      }
    }
  }
  const groups = searchEntries(entries, query);
  for (const { kind, entries: found } of groups) {
    add({ type: "heading", key: kind, label: KIND_LABELS[kind] });
    const all = groups.length === 1 || expanded === kind || found.length <= GROUP_LIMIT + 1;
    for (const entry of all ? found : found.slice(0, GROUP_LIMIT)) addResult(entry, kind);
    if (!all)
      add({ type: "all", key: `${kind}/all`, kind, count: found.length, option: options.length });
  }
  return { rows, options, found: groups.reduce((sum, group) => sum + group.entries.length, 0) };
}

export interface SearchDialogProps extends SearchSources {
  navigation: SearchNavigation;
  onClose: () => void;
}

/**
 * One box to reach anything: tools and actions, pages, measurements, scales, classifications,
 * markups, projects, settings and the guide. The index is built when the dialog opens, in memory,
 * and every keystroke searches all of it at once; only the rows on screen are drawn.
 */
export default function SearchDialog({ navigation, onClose, ...sources }: SearchDialogProps) {
  const { sourcePageLabels } = sources;
  const { session } = sources.state;
  // The dialog is modal, so nothing it lists can change while it is open.
  const [entries] = useState(() => buildSearchEntries(sources));
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<SearchKind | null>(null);
  const [active, setActive] = useState(0);
  const [view, setView] = useState({
    scrollTop: 0,
    height: 0,
    rowHeight: DEFAULT_ROW_HEIGHT,
    padding: 0,
  });
  const shortcuts = useShortcutLabels();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const { rows, options, found } = useMemo(
    () => buildRows(entries, query, expanded),
    [entries, query, expanded],
  );
  const { rowHeight } = view;
  const first = Math.max(0, Math.floor(view.scrollTop / rowHeight) - OVERSCAN);
  const last = Math.min(
    rows.length,
    Math.ceil((view.scrollTop + view.height) / rowHeight) + OVERSCAN,
  );

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const height = list.clientHeight;
      const style = getComputedStyle(list);
      const rowHeight =
        parseFloat(style.getPropertyValue("--target-current")) || DEFAULT_ROW_HEIGHT;
      const padding = parseFloat(style.paddingTop) || 0;
      setView((current) => ({ ...current, height, rowHeight, padding }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  function scrollTo(top: number) {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = top;
    setView((current) => (current.scrollTop === top ? current : { ...current, scrollTop: top }));
  }

  function search(next: string) {
    setQuery(next);
    setExpanded(null);
    setActive(0);
    scrollTo(0);
  }

  function moveTo(option: number) {
    if (options.length === 0) return;
    const next = Math.max(0, Math.min(options.length - 1, option));
    setActive(next);
    // The heading of a group stays in sight with its first result.
    const at = options[next]!;
    const top = (rows[at - 1]?.type === "heading" ? at - 1 : at) * rowHeight;
    const bottom = (at + 1) * rowHeight + view.padding * 2;
    if (top < view.scrollTop) scrollTo(top);
    else if (bottom > view.scrollTop + view.height) scrollTo(bottom - view.height);
  }

  function handleScroll(scrollTop: number) {
    if (scrollTop === view.scrollTop) return;
    setView((current) => ({ ...current, scrollTop }));
    // Scrolled by hand: the active result stays in sight, as Enter opens it.
    const top = Math.ceil((scrollTop - view.padding) / rowHeight);
    const bottom = Math.floor((scrollTop + view.height - view.padding) / rowHeight) - 1;
    const at = options[active];
    if (at === undefined || (at >= top && at <= bottom)) return;
    const below = options.findIndex((row) => row > (at < top ? top - 1 : bottom));
    const next = at < top ? below : (below < 0 ? options.length : below) - 1;
    if (next >= 0) setActive(next);
  }

  function choose(row: Option) {
    if (row.type === "all") {
      // The rows above stay where they are, so the next one takes the place of "Show all".
      setExpanded(row.kind);
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    const { entry } = row;
    if (entry.unavailable) return;
    rememberResult(entry.id);
    // Close first: focus goes back to where it was, and the shortcut handlers ignore an open dialog.
    flushSync(onClose);
    queueMicrotask(() => openSearchTarget(entry.target, navigation));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Safari reports the Enter that ends a composition only by its key code.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const page = Math.max(1, Math.floor(view.height / rowHeight) - 1);
    const combo = eventToCombo(event.nativeEvent);
    if (event.key === "ArrowDown") moveTo(active === options.length - 1 ? 0 : active + 1);
    else if (event.key === "ArrowUp") moveTo(active === 0 ? options.length - 1 : active - 1);
    else if (event.key === "PageDown") moveTo(active + page);
    else if (event.key === "PageUp") moveTo(active - page);
    else if (event.key === "Enter") {
      const row = rows[options[active] ?? -1];
      if (row && row.type !== "heading") choose(row);
    } else if (combo && getShortcutSnapshot().byCombo.get(combo) === "app.search") onClose();
    else return;
    event.preventDefault();
  }

  const optionId = (option: number) => `${id}-${option}`;

  function rowDetail({ target, detail, unavailable }: SearchEntry): string | undefined {
    if (unavailable) return unavailable;
    return target.type === "measurement" && session
      ? measurementDetail(session, sourcePageLabels, target.pageNumber, target.id)
      : detail;
  }

  return (
    <Dialog
      open
      size="large"
      title={<span className={styles.status}>Search</span>}
      className={styles.dialog}
      headerClassName={styles.header}
      bodyClassName={styles.body}
      initialFocus={inputRef}
      onClose={onClose}
      headerContent={
        <Input
          ref={inputRef}
          type="search"
          role="combobox"
          className={styles.field}
          aria-label="Search"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={options.length > 0 ? optionId(active) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            session
              ? "Search tools, pages, measurements, settings…"
              : "Search projects, settings and help…"
          }
          leading={<SearchIcon />}
          value={query}
          onChange={(event) => search(event.target.value)}
          onClear={() => {
            search("");
            inputRef.current?.focus();
          }}
          onKeyDown={handleKeyDown}
        />
      }
    >
      <div
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        aria-label="Results"
        hidden={options.length === 0}
        className={styles.list}
        onScroll={(event) => handleScroll(event.currentTarget.scrollTop)}
      >
        <div
          role="presentation"
          className={styles.rows}
          style={{ height: rows.length * rowHeight, paddingTop: first * rowHeight }}
        >
          {rows.slice(first, last).map((row) => {
            if (row.type === "heading")
              return (
                <div key={row.key} role="presentation" className={styles.heading}>
                  {row.label}
                </div>
              );
            const entry = row.type === "result" ? row.entry : null;
            const detail = entry ? rowDetail(entry) : undefined;
            const shortcut =
              entry?.target.type === "action" ? shortcuts[entry.target.action] : undefined;
            return (
              <div
                key={row.key}
                id={optionId(row.option)}
                role="option"
                aria-selected={row.option === active}
                aria-disabled={entry?.unavailable ? true : undefined}
                aria-setsize={options.length}
                aria-posinset={row.option + 1}
                className={styles.row}
                // Keeps the focus in the search field while the pointer picks.
                onMouseDown={(event) => event.preventDefault()}
                onPointerMove={() => setActive(row.option)}
                onClick={() => choose(row)}
              >
                <span className={styles.title}>
                  {row.type === "all"
                    ? `Show all ${row.count.toLocaleString("en-US")} ${KIND_LABELS[row.kind].toLowerCase()}`
                    : row.entry.title}
                </span>
                {detail && <span className={styles.detail}>{detail}</span>}
                {shortcut && <span className={styles.shortcut}>{shortcut}</span>}
              </div>
            );
          })}
        </div>
      </div>
      <p role="status" className={options.length === 0 ? styles.empty : styles.status}>
        {options.length === 0
          ? `Nothing matches “${query.trim()}”.`
          : query.trim() && `${found} ${found === 1 ? "result" : "results"}`}
      </p>
    </Dialog>
  );
}
