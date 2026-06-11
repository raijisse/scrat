import { useState } from "react";
import "./MetricToggle.css";

export type MetricMode = "progression" | "perf";
const KEY = "scrat.dashboard.metric";

export function useMetricMode(): [MetricMode, (m: MetricMode) => void] {
  const [mode, setMode] = useState<MetricMode>(() => {
    try { return localStorage.getItem(KEY) === "perf" ? "perf" : "progression"; }
    catch { return "progression"; }
  });
  const set = (m: MetricMode) => {
    setMode(m);
    try { localStorage.setItem(KEY, m); } catch { /* ignore */ }
  };
  return [mode, set];
}

export function MetricToggle({ mode, onChange }: { mode: MetricMode; onChange: (m: MetricMode) => void }) {
  return (
    <div className="metric-toggle" role="group" aria-label="Métrique">
      <button type="button" className={mode === "progression" ? "on" : ""} onClick={() => onChange("progression")}>Progression</button>
      <button type="button" className={mode === "perf" ? "on" : ""} onClick={() => onChange("perf")}>Perf</button>
    </div>
  );
}
