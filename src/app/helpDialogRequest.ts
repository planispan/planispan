type HelpDialogRequestListener = (topic: string) => void;

const listeners = new Set<HelpDialogRequestListener>();

/** Asks the Help button to open the guide on one of its topics. */
export function requestHelpDialog(topic: string): void {
  listeners.forEach((listener) => listener(topic));
}

export function subscribeHelpDialogRequests(listener: HelpDialogRequestListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
