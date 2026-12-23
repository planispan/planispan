import { expect, it, vi } from "vitest";
import { revealOnPlan, subscribePlanReveal, takePlanReveal } from "./planReveal";

it("hands the points over once, to the page they are on", () => {
  const listener = vi.fn();
  const unsubscribe = subscribePlanReveal(listener);
  const points = [{ x: 1, y: 2 }];
  revealOnPlan(3, points);
  expect(listener).toHaveBeenCalledOnce();
  expect(takePlanReveal(3)).toBe(points);
  expect(takePlanReveal(3)).toBeNull();
  unsubscribe();
  revealOnPlan(3, points);
  expect(listener).toHaveBeenCalledOnce();
  // The user is on another page: showing it later would move a view that nobody asked to move.
  expect(takePlanReveal(1)).toBeNull();
  expect(takePlanReveal(3)).toBeNull();
});
