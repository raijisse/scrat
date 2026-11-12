// src/components/GeoMap.tsx
import { useEffect, useMemo, useState } from "react";
import { geoNaturalEarth1, geoPath } from "d3-geo";
import type { FeatureCollection } from "geojson";
import type { GeoBreakdown } from "../utils/geo";
import type { Zone } from "../utils/tickerGeo";
import { ZONE_TO_COUNTRIES } from "../utils/tickerGeo";
import { fmtPct } from "../utils/format";

// Relatif à la base du build : la démo est servie depuis un sous-dossier.
const GEO_URL = `${import.meta.env.BASE_URL}world-countries.json`;
const WIDTH = 480;
const HEIGHT = 250;

function buildCountryZone(): Record<string, Zone> {
  const map: Record<string, Zone> = {};
  (Object.entries(ZONE_TO_COUNTRIES) as [Zone, string[]][]).forEach(([zone, codes]) => {
    codes.forEach((c) => (map[c] = zone));
  });
  return map;
}

interface Props {
  breakdown: GeoBreakdown;
}

export function GeoMap({ breakdown }: Props) {
  const [geo, setGeo] = useState<FeatureCollection | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(GEO_URL)
      .then((r) => r.json())
      .then((d: FeatureCollection) => { if (alive) setGeo(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const countryZone = useMemo(buildCountryZone, []);
  const pctByZone = useMemo(() => {
    const m = new Map<Zone, number>();
    breakdown.byZone.forEach((s) => m.set(s.zone, s.pct));
    return m;
  }, [breakdown]);

  const paths = useMemo(() => {
    if (!geo) return [];
    const projection = geoNaturalEarth1().fitSize([WIDTH, HEIGHT], geo);
    const pathGen = geoPath(projection);
    return geo.features.map((f, i) => {
      const id = String(f.id ?? i);
      const zone = countryZone[id] ?? null;
      const pct = zone ? pctByZone.get(zone) ?? 0 : 0;
      const opacity = pct > 0 ? Math.min(0.15 + (pct / 100) * 0.85, 1) : 1;
      // Teinte du plus lourd de l'échelle géo (comme le donut), modulée en
      // opacité : un violet en dur restait terne sur le fond sombre.
      const fill = pct > 0 ? "var(--data-seq-1)" : "var(--bg-soft)";
      return { key: id + "-" + i, d: pathGen(f) ?? "", fill, opacity, zone, pct };
    });
  }, [geo, countryZone, pctByZone]);

  if (!geo) return <div className="geo-map geo-map-loading">Carte…</div>;

  return (
    <div className="geo-map">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="geo-map-svg" role="img" aria-label="Répartition géographique du portefeuille">
        {paths.map((p) => (
          <path
            key={p.key}
            d={p.d}
            fill={p.fill}
            fillOpacity={p.opacity}
            stroke="var(--border)"
            strokeWidth={0.4}
            onMouseEnter={() => p.zone && setHover(`${p.zone} — ${fmtPct(p.pct)}`)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </svg>
      {hover && <div className="geo-map-tooltip">{hover}</div>}
    </div>
  );
}
