import { useMemo } from "react";
import type { Candle } from "../../types";

/** Mini-courbe d'un an (clôtures), avec le seuil d'alerte en pointillé. Trait neutre. */
export function MarketSpark({ candles, threshold, width = 84, height = 24 }: { candles: Candle[]; threshold?: number; width?: number; height?: number }) {
  const shape = useMemo(() => {
    if (candles.length < 2) return null;
    const step = Math.max(1, Math.floor(candles.length / 48));
    const vals = candles.filter((_, i) => i % step === 0 || i === candles.length - 1).map((c) => c.close);
    const all = threshold != null ? [...vals, threshold] : vals;
    const min = Math.min(...all);
    const max = Math.max(...all);
    const span = max - min || 1;
    const y = (v: number) => height - 1 - ((v - min) / span) * (height - 2);
    const points = vals.map((v, i) => `${((i / (vals.length - 1)) * (width - 2) + 1).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    return { points, ty: threshold != null ? y(threshold) : null };
  }, [candles, threshold, width, height]);
  if (!shape) return <span className="mk-spark mk-spark--empty" style={{ width, height }} aria-hidden="true" />;
  return (
    <svg className="mk-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {shape.ty != null && <line x1="1" x2={width - 1} y1={shape.ty} y2={shape.ty} className="mk-spark-threshold" />}
      <polyline points={shape.points} fill="none" className="mk-spark-line" />
    </svg>
  );
}

/** Petite cloche d'alerte. */
export function Bell({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </svg>
  );
}
