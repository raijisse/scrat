// src/components/GeoMap.tsx
import { useEffect, useMemo, useState } from "react";
import { geoArea, geoNaturalEarth1, geoPath } from "d3-geo";
import type { Feature, FeatureCollection, Position } from "geojson";
import type { GeoBreakdown } from "../utils/geo";
import type { Zone } from "../utils/tickerGeo";
import { ZONE_TO_COUNTRIES } from "../utils/tickerGeo";
import { geoZoneColors } from "./GeoDonut";
import { Pct } from "./ui";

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

/**
 * d3-geo veut des anneaux extérieurs dans le sens horaire ; un anneau à
 * l'envers désigne son complément, c'est-à-dire tout le globe (les Bermudes
 * du fichier). On le retourne : plus d'un hémisphère n'est jamais un pays.
 */
export function rewound<F extends Feature>(f: F): F {
  if (!f.geometry || geoArea(f) <= 2 * Math.PI) return f;
  const g = f.geometry;
  const flip = (poly: Position[][]) => poly.map((ring) => [...ring].reverse());
  if (g.type === "Polygon") return { ...f, geometry: { ...g, coordinates: flip(g.coordinates) } };
  if (g.type === "MultiPolygon") return { ...f, geometry: { ...g, coordinates: g.coordinates.map(flip) } };
  return f;
}

interface Props {
  breakdown: GeoBreakdown;
}

export function GeoMap({ breakdown }: Props) {
  const [geo, setGeo] = useState<FeatureCollection | null>(null);
  const [hover, setHover] = useState<{ zone: Zone; pct: number } | null>(null);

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
  const zoneColors = useMemo(() => geoZoneColors(breakdown.byZone), [breakdown]);

  const paths = useMemo(() => {
    if (!geo) return [];
    const projection = geoNaturalEarth1().fitSize([WIDTH, HEIGHT], geo);
    const pathGen = geoPath(projection);
    return geo.features.map(rewound).map((f, i) => {
      const id = String(f.id ?? i);
      const zone = countryZone[id] ?? null;
      const pct = zone ? pctByZone.get(zone) ?? 0 : 0;
      // La couleur de la tranche du donut, pas une opacité : un seul violet de
      // 0,15 à 1 peignait 8,3 % à 22 %. Les autres terres en neutre : en
      // --bg-soft, elles tombaient à 1,04:1 du fond en sombre (invisibles).
      const fill = (pct > 0 && zone && zoneColors.get(zone)) || "var(--data-muted)";
      return { key: id + "-" + i, d: pathGen(f) ?? "", fill, zone, pct };
    });
  }, [geo, countryZone, pctByZone, zoneColors]);

  if (!geo) return <div className="geo-map geo-map-loading">Carte…</div>;

  return (
    <div className="geo-map">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="geo-map-svg" role="img" aria-label="Répartition géographique du portefeuille">
        {paths.map((p) => (
          <path
            key={p.key}
            d={p.d}
            fill={p.fill}
            stroke="var(--border)"
            strokeWidth={0.4}
            onMouseEnter={() => p.zone && setHover({ zone: p.zone, pct: p.pct })}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </svg>
      {hover && <div className="geo-map-tooltip">{hover.zone} — <Pct value={hover.pct} /></div>}
    </div>
  );
}
