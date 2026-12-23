const LIMIT = 5;
let recent: readonly string[] = [];

/** The last results opened since the app started, newest first. */
export const getRecentResults = () => recent;

export function rememberResult(id: string): void {
  recent = [id, ...recent.filter((other) => other !== id)].slice(0, LIMIT);
}

export function clearRecentResults(): void {
  recent = [];
}
