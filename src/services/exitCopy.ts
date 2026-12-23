const EXIT_COPY_STORAGE_PREFIX = "planispan.exit-copy.";

/** The last session of a page that closed, until its own save finishes. */
export interface ExitCopy {
  /** What was saved, or about to be, when the copy was made. Anything else is newer. */
  revisions: string[];
  serialized: string;
}

function forget(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}

/**
 * Keeps the session in storage that is written at once: IndexedDB has to read before it writes, and
 * the page may be gone by then. Each exit has its own, as several tabs can close together. Returns
 * how to forget it once the save has finished.
 */
export function keepExitCopy(copy: ExitCopy): () => void {
  const key = EXIT_COPY_STORAGE_PREFIX + crypto.randomUUID();
  try {
    window.localStorage.setItem(key, JSON.stringify(copy));
  } catch {
    // No storage, or no room: the save alone has to be in time.
  }
  return () => forget(key);
}

/** The copies left by the pages that closed, each with how to forget it. */
export function readExitCopies(): Array<ExitCopy & { forget: () => void }> {
  const copies: Array<ExitCopy & { forget: () => void }> = [];
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, index) =>
      window.localStorage.key(index),
    );
    for (const key of keys) {
      if (!key?.startsWith(EXIT_COPY_STORAGE_PREFIX)) continue;
      try {
        const { revisions, serialized } = JSON.parse(
          window.localStorage.getItem(key)!,
        ) as Partial<ExitCopy>;
        if (Array.isArray(revisions) && typeof serialized === "string") {
          copies.push({ revisions, serialized, forget: () => forget(key) });
          continue;
        }
      } catch {
        // Not a copy.
      }
      forget(key);
    }
  } catch {
    // Without storage there is nothing to restore.
  }
  return copies;
}
