import "./CompactBarChart.css";

interface Props {
  values: number[];
  ariaLabel?: string;
}

export function CompactBarChart({ values, ariaLabel }: Props) {
  if (values.length === 0) {
    return <div className="compact-bar-empty">Pas encore de données</div>;
  }
  const max = Math.max(...values, 1);
  return (
    <div className="compact-bar-chart" role="img" aria-label={ariaLabel}>
      {values.map((v, i) => {
        const isLast = i === values.length - 1;
        const h = max > 0 ? Math.max(2, (v / max) * 100) : 2;
        return (
          <div
            key={i}
            className={`compact-bar${isLast ? " compact-bar-last" : ""}`}
            style={{ height: `${h}%` }}
          />
        );
      })}
    </div>
  );
}
