import { recoverableLazy } from "../../app/recoverableLazy";
import { retryableImport } from "../../app/retryableImport";

/** The markup controls; loading them also registers the overlay that draws the markups. */
export const MarkupBar = recoverableLazy(
  retryableImport(() => import("./MarkupBar")),
  "Markup",
  "direct",
);

export const prepareMarkups = () => MarkupBar.preload().catch(() => undefined);
