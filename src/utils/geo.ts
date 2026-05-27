import type { Zone, ZoneWeight } from "./tickerGeo";

export interface GeoLine {
  ticker: string;
  marketValue: number | null;
  shares: number;
  avgCost: number;
}

export interface GeoSlice {
  zone: Zone;
  value: number;
  pct: number;
}

export interface GeoBreakdown {
  byZone: GeoSlice[];
  total: number;
  unclassified: number;
}

export function computeGeoBreakdown(
  lines: GeoLine[],
  resolve: (ticker: string) => ZoneWeight[],
): GeoBreakdown {
  const totals = new Map<Zone, number>();
  let total = 0;

  for (const line of lines) {
    const value = line.marketValue ?? line.shares * line.avgCost;
    if (value === 0) continue;
    total += value;
    for (const { zone, weight } of resolve(line.ticker)) {
      totals.set(zone, (totals.get(zone) ?? 0) + value * weight);
    }
  }

  const byZone: GeoSlice[] = [...totals.entries()]
    .map(([zone, value]) => ({ zone, value, pct: total > 0 ? (value / total) * 100 : 0 }))
    .sort((a, b) => b.value - a.value);

  const unclassified = totals.get("Non classé") ?? 0;
  return { byZone, total, unclassified };
}
