export type Period = "1M" | "3M" | "1A" | "Tout";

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
