import { Suspense, useEffect, useEffectEvent, useState } from "react";
import type { SearchDialogProps } from "../features/search/SearchDialog";
import { isBlockingOverlayOpen, useShortcutHandlers } from "../utils/shortcuts/dispatcher";
import { preloadWhenIdle } from "./idlePreload";
import { recoverableLazy } from "./recoverableLazy";
import { retryableImport } from "./retryableImport";

const loadSearchDialog = retryableImport(() => import("../features/search/SearchDialog"));
const SearchDialog = recoverableLazy(loadSearchDialog, "Search", "direct");
export const preloadSearch = () => SearchDialog.preload().catch(() => undefined);

export type SearchContext = Omit<SearchDialogProps, "onClose">;

interface SearchHostProps {
  /** The app is busy opening a plan. */
  disabled: boolean;
  /** Changes when another plan opens. */
  plan: object | null;
  /** What there is to find and how to reach it, read only when the search opens. */
  getContext: () => SearchContext;
}

/**
 * Opens the search from its key or its button. The open state lives here, so opening it renders
 * nothing else again.
 */
export function SearchHost({ disabled, plan, getContext }: SearchHostProps) {
  const [opened, setOpened] = useState<{ plan: object | null; context: SearchContext } | null>(
    null,
  );
  useShortcutHandlers((action, event) => {
    if (action !== "app.search" || disabled || isBlockingOverlayOpen()) return false;
    event.preventDefault();
    setOpened({ plan, context: getContext() });
    return true;
  });
  const getPages = useEffectEvent(() => Object.values(getContext().state.session?.pages ?? {}));
  useEffect(() => {
    if (!plan || import.meta.env.MODE === "test") return;
    // One page at a time, so that not even a plan with thousands of measurements holds a frame.
    return preloadWhenIdle([
      preloadSearch,
      ...getPages().map((page) => async () => {
        (await loadSearchDialog()).prepareSearchOnPage(page);
      }),
    ]);
  }, [plan]);
  // The desktop app can open another file meanwhile; what is listed belongs to the previous plan.
  if (!opened || opened.plan !== plan) return null;
  return (
    <Suspense fallback={null}>
      <SearchDialog {...opened.context} onClose={() => setOpened(null)} />
    </Suspense>
  );
}
