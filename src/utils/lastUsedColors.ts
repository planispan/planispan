import type { MeasurementType } from "../types/domain";
import { isHexColor } from "./measurementStyle";

const lastColors = new Map<MeasurementType, string>();

/** Records the last explicit color assigned to a measurement type (for Drawing → New measurements use). */
export function rememberLastColorForType(type: MeasurementType, color: string | null): void {
  if (color === null) {
    lastColors.delete(type);
    return;
  }
  if (isHexColor(color)) lastColors.set(type, color);
}

export function getLastColorForType(type: MeasurementType): string | undefined {
  return lastColors.get(type);
}

export function resetLastColorsForTests(): void {
  lastColors.clear();
}
