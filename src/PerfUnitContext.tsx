import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

export const PERF_UNIT_KEY = "scrat.perf.unit";

export type PerfUnit = "pct" | "eur";

interface PerfUnitState {
  unit: PerfUnit;
  toggleUnit: () => void;
}

// Default: pct visible — allows usePerfUnit() to work outside provider (e.g. isolated unit tests).
const PerfUnitCtx = createContext<PerfUnitState>({ unit: "pct", toggleUnit: () => {} });

function readStoredUnit(): PerfUnit {
  try {
    const stored = localStorage.getItem(PERF_UNIT_KEY);
    if (stored === "eur") return "eur";
  } catch {
    // ignore (SSR / sandboxed env)
  }
  return "pct";
}

export function PerfUnitProvider({ children }: { children: ReactNode }) {
  const [unit, setUnit] = useState<PerfUnit>(() => readStoredUnit());

  const toggleUnit = useCallback(() => {
    setUnit((u) => {
      const next: PerfUnit = u === "pct" ? "eur" : "pct";
      try {
        localStorage.setItem(PERF_UNIT_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  return <PerfUnitCtx.Provider value={{ unit, toggleUnit }}>{children}</PerfUnitCtx.Provider>;
}

export function usePerfUnit(): PerfUnitState {
  return useContext(PerfUnitCtx);
}
