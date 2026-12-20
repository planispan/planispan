import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";

export interface ViewerInteractionCommands {
  completeCurrentDraft: () => void;
  locateMeasurement?: (measurementId: string, pointIndex?: number) => void;
}

export type ViewerInteractionCommandRegistration = (
  commands: ViewerInteractionCommands,
) => () => void;

interface RegisteredCommands {
  owner: object;
  commands: ViewerInteractionCommands;
}

interface ViewerInteractionCommandContextValue {
  registerCommands: ViewerInteractionCommandRegistration;
  completeCurrentDraft: () => void;
  locateMeasurement: (measurementId: string, pointIndex?: number) => void;
}

const ViewerInteractionCommandContext = createContext<ViewerInteractionCommandContextValue | null>(
  null,
);

let activeLocateOwner: { owner: object; locate: (measurementId: string, pointIndex?: number) => void } | null =
  null;

/** Calls the currently mounted viewer's locate handler from outside ViewerShell (e.g. Details). */
export function requestLocateMeasurement(measurementId: string, pointIndex?: number): void {
  activeLocateOwner?.locate(measurementId, pointIndex);
}

export function ViewerInteractionCommandsProvider({ children }: { children: ReactNode }) {
  const registeredRef = useRef<RegisteredCommands | null>(null);
  const registerCommands = useCallback<ViewerInteractionCommandRegistration>((commands) => {
    const owner = {};
    registeredRef.current = { owner, commands };
    if (commands.locateMeasurement) {
      activeLocateOwner = { owner, locate: commands.locateMeasurement };
    }
    return () => {
      if (registeredRef.current?.owner === owner) registeredRef.current = null;
      if (activeLocateOwner?.owner === owner) activeLocateOwner = null;
    };
  }, []);
  const completeCurrentDraft = useCallback(() => {
    registeredRef.current?.commands.completeCurrentDraft();
  }, []);
  const locateMeasurement = useCallback((measurementId: string, pointIndex?: number) => {
    registeredRef.current?.commands.locateMeasurement?.(measurementId, pointIndex);
  }, []);
  const value = useMemo(
    () => ({ registerCommands, completeCurrentDraft, locateMeasurement }),
    [completeCurrentDraft, locateMeasurement, registerCommands],
  );

  return (
    <ViewerInteractionCommandContext.Provider value={value}>
      {children}
    </ViewerInteractionCommandContext.Provider>
  );
}

export function useViewerInteractionCommandRegistration(): ViewerInteractionCommandRegistration | null {
  return useContext(ViewerInteractionCommandContext)?.registerCommands ?? null;
}

export function useViewerInteractionCommands(): Pick<
  ViewerInteractionCommandContextValue,
  "completeCurrentDraft" | "locateMeasurement"
> {
  const context = useContext(ViewerInteractionCommandContext);
  if (!context) {
    throw new Error(
      "useViewerInteractionCommands must be used inside ViewerInteractionCommandsProvider.",
    );
  }
  return {
    completeCurrentDraft: context.completeCurrentDraft,
    locateMeasurement: context.locateMeasurement,
  };
}
