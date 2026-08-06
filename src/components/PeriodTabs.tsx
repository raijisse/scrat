export type Period = "1M" | "3M" | "1A" | "Tout";

export function PeriodTabs({
  value,
  onChange,
  clamped,
}: {
  value: Period;
  onChange: (p: Period) => void;
  clamped?: Set<Period>;
}) {
  const periods: Period[] = ["1M", "3M", "1A", "Tout"];
  return (
    <div className="period-tabs" role="group" aria-label="Période">
      {periods.map((p) => {
        const isClamped = clamped?.has(p) ?? false;
        const classes = [p === value ? "on" : "", isClamped ? "period-tab-clamp" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={p}
            type="button"
            className={classes}
            onClick={() => onChange(p)}
            title={isClamped ? "fenêtre ramenée au début de vos données" : undefined}
          >
            {p}
            {isClamped && (
              <span className="period-tab-dot" aria-hidden="true"> ·</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
