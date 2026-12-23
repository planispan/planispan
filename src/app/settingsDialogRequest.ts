import type { SettingsSectionId } from "./SettingsDialog";

type SettingsDialogRequestListener = (
  section: SettingsSectionId | undefined,
  setting: string | undefined,
) => void;

const listeners = new Set<SettingsDialogRequestListener>();

/** Asks the single Settings button to open its dialog, on `section` and one of its settings. */
export function requestSettingsDialog(section?: SettingsSectionId, setting?: string): void {
  listeners.forEach((listener) => listener(section, setting));
}

export function subscribeSettingsDialogRequests(listener: SettingsDialogRequestListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
