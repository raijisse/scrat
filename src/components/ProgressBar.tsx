import "./ProgressBar.css";

interface Props {
  value: number;
  color: string;
}

export function ProgressBar({ value, color }: Props) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div className="progress-bar">
      <div
        className="progress-bar-fill"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
      <span className="progress-bar-label">{clamped.toFixed(1)}%</span>
    </div>
  );
}
