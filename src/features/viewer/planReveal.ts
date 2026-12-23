import type { Point } from "../../types/domain";

let request: { pageNumber: number; points: readonly Point[] } | null = null;
const listeners = new Set<() => void>();

/** Asks the plan to bring some points of a page into view, now or once that page has loaded. */
export function revealOnPlan(pageNumber: number, points: readonly Point[]): void {
  request = { pageNumber, points };
  listeners.forEach((listener) => listener());
}

/** The points to bring into view on this page, once. Being on another page drops the request. */
export function takePlanReveal(pageNumber: number): readonly Point[] | null {
  const taken = request?.pageNumber === pageNumber ? request.points : null;
  request = null;
  return taken;
}

export function subscribePlanReveal(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
