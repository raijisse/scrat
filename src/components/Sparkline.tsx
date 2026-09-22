import { useMemo } from "react";
import type { DailyPoint } from "../types";

interface Props {
  points: DailyPoint[];
  width?: number;
  height?: number;
  /** Nombre de points conservés. Au-delà, la forme ne gagne rien et le path
   *  grossit pour rien — une ligne de compte peut avoir 3 650 jours. */
  samples?: number;
}

/**
 * Tendance d'un compte, en trait nu.
 *
 * Volontairement NEUTRE en couleur : la tendance se lit à la forme. Le vert et
 * le rouge restent réservés à la performance chiffrée, sinon une liste de dix
 * comptes porte vingt objets colorés et ne hiérarchise plus rien.
 *
 * Pas de recharts ici : un sparkline est un `<polyline>`, et monter un
 * ResponsiveContainer par ligne de liste coûterait un ResizeObserver par ligne.
 */
export function Sparkline({ points, width = 54, height = 18, samples = 32 }: Props) {
  const d = useMemo(() => {
    if (points.length < 2) return null;
    const step = Math.max(1, Math.floor(points.length / samples));
    const vals = points.filter((_, i) => i % step === 0).map((p) => p.total);
    if (vals.length < 2) return null;

    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    // 1px de marge haut et bas : sinon le trait est coupé par les bords aux
    // extrêmes de la série.
    return vals
      .map((v, i) => {
        const x = (i / (vals.length - 1)) * (width - 2) + 1;
        const y = height - 1 - ((v - min) / span) * (height - 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [points, width, height, samples]);

  if (!d) return <span className="sparkline sparkline-empty" aria-hidden />;

  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <polyline
        points={d}
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
