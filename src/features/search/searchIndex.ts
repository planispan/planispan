import type { ActionId } from "../../utils/shortcuts/bindings";
import type { SettingsSectionId } from "../../app/SettingsDialog";

/** Kinds of result, in the order they are listed when they match equally well. */
export const SEARCH_KINDS = [
  "action",
  "measurement",
  "page",
  "scale",
  "classification",
  "markup",
  "project",
  "setting",
  "help",
] as const;

export type SearchKind = (typeof SEARCH_KINDS)[number];

/** What a result opens. */
export type SearchTarget =
  | { type: "action"; action: ActionId }
  | { type: "command"; run: () => void }
  | { type: "measurement" | "markup" | "scale"; pageNumber: number; id: string }
  | { type: "page"; pageNumber: number }
  | { type: "classification"; dimensionId: string }
  | { type: "project"; projectId: string }
  | { type: "setting"; section: SettingsSectionId; label?: string }
  | { type: "help"; topic: string };

export interface SearchEntry {
  /** Stable between openings, so the recent results can be found again. */
  readonly id: string;
  readonly kind: SearchKind;
  readonly title: string;
  readonly target: SearchTarget;
  /** The title and the other words it is found by, as `searchKey` writes them. */
  readonly titleKey: string;
  readonly wordsKey: string;
  /** Text beside the title. A measurement has none: its value is worked out for visible rows only. */
  readonly detail?: string;
  /** Why it cannot be opened now. */
  readonly unavailable?: string;
}

// eslint-disable-next-line no-control-regex -- Plain ASCII needs no accent folding.
const ASCII = /^[\x00-\x7f]*$/;

/** Case and accent insensitive form of a text. */
export function searchKey(text: string): string {
  return (ASCII.test(text) ? text : text.normalize("NFD").replace(/\p{M}/gu, "")).toLowerCase();
}

export function searchEntry(
  entry: Omit<SearchEntry, "titleKey" | "wordsKey"> & { words?: string },
): SearchEntry {
  const { words = "", ...rest } = entry;
  return { ...rest, titleKey: searchKey(entry.title), wordsKey: searchKey(words) };
}

const WORD = /[\p{L}\p{N}]/u;

/** Whether a word of `text` starts with `token`. */
function startsWord(text: string, token: string): boolean {
  for (let at = text.indexOf(token); at >= 0; at = text.indexOf(token, at + 1)) {
    if (at === 0 || !WORD.test(text[at - 1]!)) return true;
  }
  return false;
}

/**
 * Ranks from best to worst: whole title, its start, word starts, inside it, part of the query in it
 * and the rest in the other words, and only in those.
 */
const RANKS = 6;

function rank(entry: SearchEntry, tokens: readonly string[], whole: string): number {
  const { titleKey, wordsKey } = entry;
  let worst = 2;
  let inTitle = false;
  for (const token of tokens) {
    if (titleKey.includes(token)) {
      inTitle = true;
      if (worst === 2 && !startsWord(titleKey, token)) worst = 3;
    } else if (token.length > 1 && startsWord(wordsKey, token)) worst = 4;
    else return -1;
  }
  // The guide names its topics after what they explain, which goes first.
  if (worst === 2 && titleKey.startsWith(whole))
    return titleKey === whole && entry.kind !== "help" ? 0 : 1;
  return worst === 4 && !inTitle ? 5 : worst;
}

export interface SearchGroup {
  readonly kind: SearchKind;
  readonly entries: readonly SearchEntry[];
}

/**
 * The entries every word of the query is found in, grouped by kind with the best group first.
 * Inside a group equal matches keep the order they came in, after them those that cannot be opened
 * now. An empty query keeps everything.
 */
export function searchEntries(entries: readonly SearchEntry[], query: string): SearchGroup[] {
  const tokens = searchKey(query).split(/\s+/).filter(Boolean);
  const whole = tokens.join(" ");
  const found = new Map<SearchKind, SearchEntry[][]>();
  for (const entry of entries) {
    const at = tokens.length === 0 ? 0 : rank(entry, tokens, whole);
    if (at < 0) continue;
    let ranks = found.get(entry.kind);
    if (!ranks) found.set(entry.kind, (ranks = Array.from({ length: RANKS * 2 }, () => [])));
    ranks[at * 2 + Number(entry.unavailable !== undefined)]!.push(entry);
  }
  return SEARCH_KINDS.flatMap((kind) => {
    const ranks = found.get(kind);
    return ranks
      ? [{ kind, best: Math.floor(ranks.findIndex((list) => list.length > 0) / 2), ranks }]
      : [];
  })
    .sort((a, b) => a.best - b.best)
    .map(({ kind, ranks }) => ({ kind, entries: ranks.flat() }));
}
