import { flushSync } from "react-dom";

/**
 * Edits that live outside the session until they are confirmed, such as a note or the text of a
 * markup. They enter the session when the page closes, before anything decides what to save.
 *
 * A real `beforeunload` runs its listeners in the order they were added and skips the ones added
 * meanwhile, so the save of the session those edits produce cannot wait for its own listener: it
 * asks `isFlushingForExit` instead. This listener is added on import, ahead of the app's.
 */
const pending = new Set<() => void>();
let flushing = false;

/** Runs `save` when the page closes. Returns how to stop. */
export function flushOnExit(save: () => void): () => void {
  pending.add(save);
  return () => void pending.delete(save);
}

/** Whether the session is changing because the page closes: it has to be saved right away. */
export const isFlushingForExit = () => flushing;

window.addEventListener("beforeunload", () => {
  if (!pending.size) return;
  flushing = true;
  try {
    flushSync(() => {
      for (const save of [...pending]) save();
    });
  } finally {
    flushing = false;
  }
});
