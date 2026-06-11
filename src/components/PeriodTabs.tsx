export type Period = "1M" | "3M" | "1A" | "Tout";

const WINDOW: Record<Period, number | null> = { "1M": 1, "3M": 3, "1A": 12, Tout: null };

export function slicePeriod<T>(points: T[], period: Period): T[] {
  const n = WINDOW[period];
  return n == null ? points : points.slice(-n);
}

export function PeriodTabs({
  value,
  onChange,
}: {
  value: Period;
  onChange: (p: Period) => void;
}) {
  const periods: Period[] = ["1M", "3M", "1A", "Tout"];
  return (
    <div className="period-tabs" role="group" aria-label="Période">
      {periods.map((p) => (
        <button
          key={p}
          type="button"
          className={p === value ? "on" : ""}
          onClick={() => onChange(p)}
        >
          {p}
        </button>
      ))}
    </div>
  );
}
