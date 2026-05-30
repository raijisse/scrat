# Portfolio Geographic Breakdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the portfolio's geographic exposure in the Portfolio tab as a donut + violet world map, with a simple per-asset zone editor.

**Architecture:** A hand-maintained default table maps each ticker to weighted macro-zones; per-device user overrides live in `localStorage` and merge on top. A pure function aggregates portfolio market values by zone; React components render the donut (recharts, already present), the world map (`react-simple-maps`), and the editor. Frontend-only — no Rust changes.

**Tech Stack:** React 19 + TypeScript, recharts (existing), `d3-geo` (+ alpha-3 world GeoJSON, new — `react-simple-maps` was dropped: it declares peer `react@<=18` and does not support React 19), vitest.

---

### Task 1: Zones, default table, and resolver

**Files:**
- Create: `src/utils/tickerGeo.ts`
- Test: `src/utils/__tests__/geo.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// src/utils/__tests__/geo.test.ts
import { describe, it, expect } from "vitest";
import { resolveZones, ZONE_ORDER, type ZoneWeight } from "../tickerGeo";

describe("resolveZones", () => {
  it("returns the default breakdown for a known ticker", () => {
    expect(resolveZones("ESE.PA", {})).toEqual([{ zone: "Amérique du Nord", weight: 1 }]);
  });

  it("returns Non classé for an unknown ticker", () => {
    expect(resolveZones("XXX.PA", {})).toEqual([{ zone: "Non classé", weight: 1 }]);
  });

  it("prefers an override over the default table", () => {
    const overrides: Record<string, ZoneWeight[]> = { "ESE.PA": [{ zone: "Europe", weight: 1 }] };
    expect(resolveZones("ESE.PA", overrides)).toEqual([{ zone: "Europe", weight: 1 }]);
  });

  it("default WPEA weights sum to 1", () => {
    const sum = resolveZones("WPEA.PA", {}).reduce((s, z) => s + z.weight, 0);
    expect(sum).toBeCloseTo(1, 5);
  });

  it("exposes every zone in ZONE_ORDER", () => {
    expect(ZONE_ORDER).toContain("Chine");
    expect(ZONE_ORDER).toContain("Non classé");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/utils/__tests__/geo.test.ts`
Expected: FAIL — cannot resolve `../tickerGeo`.

- [ ] **Step 3: Write the implementation**

```typescript
// src/utils/tickerGeo.ts
export type Zone =
  | "Amérique du Nord"
  | "Amérique latine"
  | "Europe"
  | "Chine"
  | "Japon"
  | "Reste de l'Asie"
  | "Reste du monde"
  | "Non classé";

export interface ZoneWeight {
  zone: Zone;
  weight: number; // 0..1, weights for a ticker sum to 1
}

// Display order = donut slice order. "Non classé" last.
export const ZONE_ORDER: Zone[] = [
  "Amérique du Nord",
  "Europe",
  "Chine",
  "Japon",
  "Reste de l'Asie",
  "Amérique latine",
  "Reste du monde",
  "Non classé",
];

// Hand-maintained defaults. Weights are approximate and user-editable.
export const DEFAULT_TICKER_GEO: Record<string, ZoneWeight[]> = {
  "ESE.PA": [{ zone: "Amérique du Nord", weight: 1 }],
  "EUEAA.XC": [{ zone: "Europe", weight: 1 }],
  "SEL.PA": [{ zone: "Europe", weight: 1 }],
  "DG.PA": [{ zone: "Europe", weight: 1 }],
  "SAN.PA": [{ zone: "Europe", weight: 1 }],
  "BNP.PA": [{ zone: "Europe", weight: 1 }],
  "WPEA.PA": [
    { zone: "Amérique du Nord", weight: 0.7 },
    { zone: "Europe", weight: 0.18 },
    { zone: "Japon", weight: 0.06 },
    { zone: "Reste de l'Asie", weight: 0.06 },
  ],
  "PAEEM.PA": [
    { zone: "Chine", weight: 0.26 },
    { zone: "Reste de l'Asie", weight: 0.55 },
    { zone: "Amérique latine", weight: 0.08 },
    { zone: "Reste du monde", weight: 0.11 },
  ],
};

// ISO 3166-1 alpha-3 codes per zone, for map fill. Representative, extendable.
export const ZONE_TO_COUNTRIES: Record<Zone, string[]> = {
  "Amérique du Nord": ["USA", "CAN"],
  "Amérique latine": ["BRA", "MEX", "ARG", "CHL", "COL", "PER"],
  Europe: ["FRA", "DEU", "GBR", "CHE", "NLD", "ESP", "ITA", "SWE", "DNK", "BEL", "FIN", "NOR", "IRL", "PRT", "AUT"],
  Chine: ["CHN", "HKG"],
  Japon: ["JPN"],
  "Reste de l'Asie": ["IND", "TWN", "KOR", "IDN", "MYS", "THA", "PHL", "SGP", "AUS", "NZL"],
  "Reste du monde": ["ZAF", "SAU", "ARE", "TUR", "QAT"],
  "Non classé": [],
};

/** Override if present, else default table, else Non classé. */
export function resolveZones(ticker: string, overrides: Record<string, ZoneWeight[]>): ZoneWeight[] {
  if (overrides[ticker]?.length) return overrides[ticker];
  if (DEFAULT_TICKER_GEO[ticker]?.length) return DEFAULT_TICKER_GEO[ticker];
  return [{ zone: "Non classé", weight: 1 }];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/utils/__tests__/geo.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/utils/tickerGeo.ts src/utils/__tests__/geo.test.ts
git commit -m "feat(portfolio): geo zones + ticker default table + resolver"
```

---

### Task 2: localStorage overrides

**Files:**
- Create: `src/utils/geoOverrides.ts`
- Test: `src/utils/__tests__/geoOverrides.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// src/utils/__tests__/geoOverrides.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { loadOverrides, saveOverride, clearOverride, OVERRIDES_KEY } from "../geoOverrides";

describe("geoOverrides", () => {
  beforeEach(() => localStorage.clear());

  it("returns {} when nothing stored", () => {
    expect(loadOverrides()).toEqual({});
  });

  it("saves and loads an override", () => {
    saveOverride("ESE.PA", [{ zone: "Europe", weight: 1 }]);
    expect(loadOverrides()["ESE.PA"]).toEqual([{ zone: "Europe", weight: 1 }]);
  });

  it("clears a single ticker override", () => {
    saveOverride("ESE.PA", [{ zone: "Europe", weight: 1 }]);
    clearOverride("ESE.PA");
    expect(loadOverrides()).toEqual({});
  });

  it("returns {} on corrupt JSON", () => {
    localStorage.setItem(OVERRIDES_KEY, "{not json");
    expect(loadOverrides()).toEqual({});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/utils/__tests__/geoOverrides.test.ts`
Expected: FAIL — cannot resolve `../geoOverrides`.

- [ ] **Step 3: Write the implementation**

```typescript
// src/utils/geoOverrides.ts
import type { ZoneWeight } from "./tickerGeo";

export const OVERRIDES_KEY = "scrat:tickerGeoOverrides";

export type Overrides = Record<string, ZoneWeight[]>;

export function loadOverrides(): Overrides {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Overrides) : {};
  } catch {
    return {};
  }
}

export function saveOverride(ticker: string, weights: ZoneWeight[]): Overrides {
  const next = { ...loadOverrides(), [ticker]: weights };
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(next));
  return next;
}

export function clearOverride(ticker: string): Overrides {
  const next = { ...loadOverrides() };
  delete next[ticker];
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(next));
  return next;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/utils/__tests__/geoOverrides.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/utils/geoOverrides.ts src/utils/__tests__/geoOverrides.test.ts
git commit -m "feat(portfolio): localStorage geo overrides"
```

---

### Task 3: `computeGeoBreakdown` aggregation

**Files:**
- Create: `src/utils/geo.ts`
- Test: append to `src/utils/__tests__/geo.test.ts`

- [ ] **Step 1: Write the failing test (append to geo.test.ts)**

```typescript
// append to src/utils/__tests__/geo.test.ts
import { computeGeoBreakdown } from "../geo";

const resolve = (t: string) => resolveZones(t, {});

describe("computeGeoBreakdown", () => {
  it("returns empty breakdown for no lines", () => {
    const r = computeGeoBreakdown([], resolve);
    expect(r.total).toBe(0);
    expect(r.byZone).toEqual([]);
    expect(r.unclassified).toBe(0);
  });

  it("uses marketValue and assigns a mono-zone line fully", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "ESE.PA", marketValue: 1000, shares: 1, avgCost: 1 }],
      resolve,
    );
    expect(r.total).toBe(1000);
    expect(r.byZone[0]).toEqual({ zone: "Amérique du Nord", value: 1000, pct: 100 });
  });

  it("falls back to shares*avgCost when marketValue is null", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "ESE.PA", marketValue: null, shares: 2, avgCost: 50 }],
      resolve,
    );
    expect(r.total).toBe(100);
  });

  it("splits a multi-zone ticker by weight", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "WPEA.PA", marketValue: 1000, shares: 1, avgCost: 1 }],
      resolve,
    );
    const us = r.byZone.find((s) => s.zone === "Amérique du Nord");
    expect(us?.value).toBeCloseTo(700, 5);
    expect(us?.pct).toBeCloseTo(70, 5);
  });

  it("reports unclassified value for unknown tickers", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "ZZZ.PA", marketValue: 500, shares: 1, avgCost: 1 }],
      resolve,
    );
    expect(r.unclassified).toBe(500);
  });

  it("sorts zones by value descending", () => {
    const r = computeGeoBreakdown(
      [
        { ticker: "ESE.PA", marketValue: 100, shares: 1, avgCost: 1 }, // Amérique du Nord
        { ticker: "EUEAA.XC", marketValue: 300, shares: 1, avgCost: 1 }, // Europe
      ],
      resolve,
    );
    expect(r.byZone[0].zone).toBe("Europe");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/utils/__tests__/geo.test.ts`
Expected: FAIL — cannot resolve `../geo`.

- [ ] **Step 3: Write the implementation**

```typescript
// src/utils/geo.ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/utils/__tests__/geo.test.ts`
Expected: PASS (all geo + computeGeoBreakdown tests).

- [ ] **Step 5: Commit**

```bash
git add src/utils/geo.ts src/utils/__tests__/geo.test.ts
git commit -m "feat(portfolio): computeGeoBreakdown aggregation"
```

---

### Task 4: Install map dependency + world GeoJSON ✅ DONE (commit 396a979)

`react-simple-maps@3` was rejected — it declares peer `react@^16.8 || 17 || 18`, incompatible with this repo's React 19. Switched to `d3-geo` + a plain GeoJSON whose feature `id` is the ISO alpha-3 code, matching `ZONE_TO_COUNTRIES` directly (eliminates the numeric-id↔alpha-3 mismatch the earlier self-review flagged).

**Files:**
- Modify: `package.json` — added `d3-geo@^3`, `@types/d3-geo` (dev)
- Create: `public/world-countries.json` (~257KB, 180 features, `id` = alpha-3)

Done via:
```bash
npm install d3-geo@^3 && npm install -D @types/d3-geo
curl -fsSL -o public/world-countries.json https://raw.githubusercontent.com/johan/world.geo.json/master/countries.geo.json
npm run build   # succeeds
```

---

### Task 5: GeoDonut component

**Files:**
- Create: `src/components/GeoDonut.tsx`
- Test: `src/components/__tests__/GeoDonut.test.tsx`

- [ ] **Step 1: Write the failing render test**

```tsx
// src/components/__tests__/GeoDonut.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { GeoDonut } from "../GeoDonut";

describe("GeoDonut", () => {
  it("renders a legend row per zone with its percentage", () => {
    render(
      <GeoDonut
        breakdown={{
          total: 1000,
          unclassified: 0,
          byZone: [
            { zone: "Europe", value: 600, pct: 60 },
            { zone: "Amérique du Nord", value: 400, pct: 40 },
          ],
        }}
        currency="EUR"
      />,
    );
    expect(screen.getByText("Europe")).toBeInTheDocument();
    expect(screen.getByText(/60[.,]0\s*%/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/components/__tests__/GeoDonut.test.tsx`
Expected: FAIL — cannot resolve `../GeoDonut`.

- [ ] **Step 3: Write the implementation**

```tsx
// src/components/GeoDonut.tsx
import { PieChart, Pie, Cell, ResponsiveContainer } from "recharts";
import type { GeoBreakdown } from "../utils/geo";
import type { Zone } from "../utils/tickerGeo";
import { ZONE_ORDER } from "../utils/tickerGeo";
import { formatCurrency } from "../utils";

// Stepped violet shades; "Non classé" is grey.
const ZONE_COLOR: Record<Zone, string> = {
  "Amérique du Nord": "#7c3aed",
  Europe: "#9061f9",
  Chine: "#a78bfa",
  Japon: "#b794f6",
  "Reste de l'Asie": "#c4b5fd",
  "Amérique latine": "#6d28d9",
  "Reste du monde": "#553c9a",
  "Non classé": "#9ca3af",
};

interface Props {
  breakdown: GeoBreakdown;
  currency: string;
}

export function GeoDonut({ breakdown, currency }: Props) {
  if (breakdown.total === 0) {
    return <div className="geo-empty">Aucune donnée géographique</div>;
  }
  const data = breakdown.byZone;
  return (
    <div className="geo-donut">
      <div className="geo-donut-chart">
        <ResponsiveContainer width="100%" height={220}>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="zone" innerRadius={55} outerRadius={90} paddingAngle={2}>
              {data.map((s) => (
                <Cell key={s.zone} fill={ZONE_COLOR[s.zone]} stroke="var(--bg-card)" />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="geo-legend">
        {[...data]
          .sort((a, b) => ZONE_ORDER.indexOf(a.zone) - ZONE_ORDER.indexOf(b.zone))
          .map((s) => (
            <li key={s.zone} className="geo-legend-row">
              <span className="geo-legend-swatch" style={{ background: ZONE_COLOR[s.zone] }} />
              <span className="geo-legend-zone">{s.zone}</span>
              <span className="geo-legend-pct">{s.pct.toFixed(1)} %</span>
              <span className="geo-legend-amount">{formatCurrency(s.value, currency)}</span>
            </li>
          ))}
      </ul>
      {breakdown.unclassified > 0 && (
        <p className="geo-hint">
          {formatCurrency(breakdown.unclassified, currency)} non classé — assigne une zone à ces actifs ci-dessous.
        </p>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/components/__tests__/GeoDonut.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/GeoDonut.tsx src/components/__tests__/GeoDonut.test.tsx
git commit -m "feat(portfolio): GeoDonut chart"
```

---

### Task 6: GeoMap component (d3-geo, React 19-safe)

**Files:**
- Create: `src/components/GeoMap.tsx`

Renders the world map directly as SVG using `d3-geo` (`geoNaturalEarth1` projection + `geoPath`). The GeoJSON at `public/world-countries.json` exposes each country's ISO alpha-3 as `feature.id`, which matches `ZONE_TO_COUNTRIES` keys directly. Each country is filled with violet (`rgba(124,58,237,α)`) where α scales with the `%` of the zone it belongs to; untouched countries use `var(--bg-soft)`.

- [ ] **Step 1: Write the implementation**

```tsx
// src/components/GeoMap.tsx
import { useEffect, useMemo, useState } from "react";
import { geoNaturalEarth1, geoPath } from "d3-geo";
import type { FeatureCollection } from "geojson";
import type { GeoBreakdown } from "../utils/geo";
import type { Zone } from "../utils/tickerGeo";
import { ZONE_TO_COUNTRIES } from "../utils/tickerGeo";

const GEO_URL = "/world-countries.json";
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
      const opacity = pct > 0 ? Math.min(0.15 + (pct / 100) * 0.85, 1) : 0;
      const fill = opacity > 0 ? `rgba(124, 58, 237, ${opacity.toFixed(3)})` : "var(--bg-soft)";
      return { key: id + "-" + i, d: pathGen(f) ?? "", fill, zone, pct };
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
            stroke="var(--border)"
            strokeWidth={0.4}
            onMouseEnter={() => p.zone && setHover(`${p.zone} — ${p.pct.toFixed(1)} %`)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </svg>
      {hover && <div className="geo-map-tooltip">{hover}</div>}
    </div>
  );
}
```

Note on types: `geoNaturalEarth1().fitSize` and `geoPath(projection)` accept GeoJSON objects; `@types/d3-geo` pulls in `@types/geojson`, so `FeatureCollection` resolves without installing anything. If TS complains that `geoPath(...)(f)` needs a `GeoPermissibleObjects`, the `Feature` from a `FeatureCollection` already satisfies it — do not add `as any`.

- [ ] **Step 2: Verify it typechecks and builds**

Run: `npm run build`
Expected: `tsc` passes and build succeeds. (No unit test — visual component verified in Task 8.)

- [ ] **Step 3: Commit**

```bash
git add src/components/GeoMap.tsx
git commit -m "feat(portfolio): GeoMap violet world map (d3-geo)"
```

---

### Task 7: GeoZoneEditor component

**Files:**
- Create: `src/components/GeoZoneEditor.tsx`
- Test: `src/components/__tests__/GeoZoneEditor.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// src/components/__tests__/GeoZoneEditor.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { GeoZoneEditor } from "../GeoZoneEditor";

describe("GeoZoneEditor", () => {
  it("saves a single-zone assignment", () => {
    const onSave = vi.fn();
    render(
      <GeoZoneEditor
        ticker="ESE.PA"
        current={[{ zone: "Amérique du Nord", weight: 1 }]}
        onSave={onSave}
        onReset={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Zone"), { target: { value: "Europe" } });
    fireEvent.click(screen.getByText("Enregistrer"));
    expect(onSave).toHaveBeenCalledWith("ESE.PA", [{ zone: "Europe", weight: 1 }]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/components/__tests__/GeoZoneEditor.test.tsx`
Expected: FAIL — cannot resolve `../GeoZoneEditor`.

- [ ] **Step 3: Write the implementation**

```tsx
// src/components/GeoZoneEditor.tsx
import { useState } from "react";
import type { Zone, ZoneWeight } from "../utils/tickerGeo";
import { ZONE_ORDER } from "../utils/tickerGeo";

interface Props {
  ticker: string;
  current: ZoneWeight[];
  onSave: (ticker: string, weights: ZoneWeight[]) => void;
  onReset: (ticker: string) => void;
  onClose: () => void;
}

const EDITABLE_ZONES = ZONE_ORDER.filter((z) => z !== "Non classé");

export function GeoZoneEditor({ ticker, current, onSave, onReset, onClose }: Props) {
  const [advanced, setAdvanced] = useState(current.length > 1);
  const [single, setSingle] = useState<Zone>(current[0]?.zone ?? "Europe");
  const [rows, setRows] = useState<ZoneWeight[]>(
    current.length > 1 ? current : [{ zone: single, weight: 1 }],
  );

  const save = () => {
    if (!advanced) {
      onSave(ticker, [{ zone: single, weight: 1 }]);
    } else {
      const total = rows.reduce((s, r) => s + r.weight, 0) || 1;
      onSave(ticker, rows.map((r) => ({ zone: r.zone, weight: r.weight / total })));
    }
    onClose();
  };

  return (
    <div className="geo-editor" role="dialog" aria-label={`Zones pour ${ticker}`}>
      <header className="geo-editor-head">
        <strong>{ticker}</strong>
        <button className="geo-editor-close" onClick={onClose} aria-label="Fermer">×</button>
      </header>

      {!advanced ? (
        <label className="geo-editor-field">
          Zone
          <select value={single} onChange={(e) => setSingle(e.target.value as Zone)}>
            {EDITABLE_ZONES.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        </label>
      ) : (
        <div className="geo-editor-rows">
          {rows.map((r, i) => (
            <div key={i} className="geo-editor-row">
              <select
                value={r.zone}
                onChange={(e) =>
                  setRows(rows.map((x, j) => (j === i ? { ...x, zone: e.target.value as Zone } : x)))
                }
              >
                {EDITABLE_ZONES.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(r.weight * 100)}
                onChange={(e) =>
                  setRows(rows.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) / 100 } : x)))
                }
              />
              <span>%</span>
              <button onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Retirer">−</button>
            </div>
          ))}
          <button className="geo-editor-add" onClick={() => setRows([...rows, { zone: "Europe", weight: 0 }])}>
            + Ajouter une zone
          </button>
        </div>
      )}

      <button className="geo-editor-toggle" onClick={() => setAdvanced(!advanced)}>
        {advanced ? "Revenir à une seule zone" : "Répartir sur plusieurs zones"}
      </button>

      <footer className="geo-editor-actions">
        <button onClick={() => { onReset(ticker); onClose(); }}>Réinitialiser</button>
        <button className="geo-editor-primary" onClick={save}>Enregistrer</button>
      </footer>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/components/__tests__/GeoZoneEditor.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/GeoZoneEditor.tsx src/components/__tests__/GeoZoneEditor.test.tsx
git commit -m "feat(portfolio): per-asset zone editor"
```

---

### Task 8: Wire the geographic section into PortfolioPage

**Files:**
- Modify: `src/pages/PortfolioPage.tsx`
- Modify: `src/pages/PortfolioPage.css`

- [ ] **Step 1: Add state + breakdown computation to PortfolioPage**

In `src/pages/PortfolioPage.tsx`, add imports near the top:

```tsx
import { useMemo, useState } from "react";
import { computeGeoBreakdown } from "../utils/geo";
import { resolveZones } from "../utils/tickerGeo";
import { loadOverrides, saveOverride, clearOverride, type Overrides } from "../utils/geoOverrides";
import { GeoDonut } from "../components/GeoDonut";
import { GeoMap } from "../components/GeoMap";
import { GeoZoneEditor } from "../components/GeoZoneEditor";
```

Inside `PortfolioPage`, after `allLines` is built, add:

```tsx
  const [overrides, setOverrides] = useState<Overrides>(() => loadOverrides());
  const [editing, setEditing] = useState<string | null>(null);

  const resolve = useMemo(() => (t: string) => resolveZones(t, overrides), [overrides]);

  const geo = useMemo(
    () =>
      computeGeoBreakdown(
        allLines.map((l) => ({
          ticker: l.ticker,
          marketValue: l.marketValue,
          shares: l.shares,
          avgCost: l.avgCost,
        })),
        resolve,
      ),
    [allLines, resolve],
  );

  const uniqueTickers = useMemo(
    () => [...new Map(allLines.map((l) => [l.ticker, l])).values()],
    [allLines],
  );

  const handleSave = (ticker: string, weights: { zone: import("../utils/tickerGeo").Zone; weight: number }[]) =>
    setOverrides(saveOverride(ticker, weights));
  const handleReset = (ticker: string) => setOverrides(clearOverride(ticker));
```

- [ ] **Step 2: Add the geographic section JSX**

In `src/pages/PortfolioPage.tsx`, insert this block between the closing `</div>` of `portfolio-summary` and the opening of `portfolio-table-wrap`:

```tsx
      <section className="portfolio-geo">
        <h2 className="portfolio-geo-title">Origine géographique</h2>
        <div className="portfolio-geo-grid">
          <GeoDonut breakdown={geo} currency={currency} />
          <GeoMap breakdown={geo} />
        </div>
        <ul className="geo-assets">
          {uniqueTickers.map((l) => {
            const zones = resolve(l.ticker);
            const label = zones.length === 1 ? zones[0].zone : `${zones.length} zones`;
            return (
              <li key={l.ticker} className="geo-asset-row">
                <span className="geo-asset-ticker">{l.ticker}</span>
                <button className="geo-asset-badge" onClick={() => setEditing(l.ticker)}>
                  {label} ✎
                </button>
                {editing === l.ticker && (
                  <GeoZoneEditor
                    ticker={l.ticker}
                    current={zones}
                    onSave={handleSave}
                    onReset={handleReset}
                    onClose={() => setEditing(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>
```

- [ ] **Step 3: Add styles**

Append to `src/pages/PortfolioPage.css`:

```css
.portfolio-geo { margin: 1.5rem 0; }
.portfolio-geo-title { font-size: 1rem; color: var(--text-secondary); margin: 0 0 0.75rem; }
.portfolio-geo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; align-items: center; }
@media (max-width: 720px) { .portfolio-geo-grid { grid-template-columns: 1fr; } }
.geo-legend { list-style: none; padding: 0; margin: 0.75rem 0 0; }
.geo-legend-row { display: grid; grid-template-columns: 14px 1fr auto auto; gap: 0.5rem; align-items: center; padding: 0.2rem 0; font-size: 0.85rem; }
.geo-legend-swatch { width: 12px; height: 12px; border-radius: 3px; }
.geo-legend-pct { font-variant-numeric: tabular-nums; color: var(--text-primary); }
.geo-legend-amount { font-variant-numeric: tabular-nums; color: var(--text-secondary); }
.geo-hint { font-size: 0.8rem; color: var(--amber); margin-top: 0.5rem; }
.geo-empty { color: var(--text-tertiary); padding: 2rem; text-align: center; }
.geo-map { position: relative; }
.geo-map-tooltip { position: absolute; top: 8px; right: 8px; background: var(--bg-elevated); border: 1px solid var(--border); border-radius: 6px; padding: 0.25rem 0.5rem; font-size: 0.8rem; }
.geo-assets { list-style: none; padding: 0; margin: 1rem 0 0; display: flex; flex-wrap: wrap; gap: 0.5rem; }
.geo-asset-row { position: relative; display: flex; align-items: center; gap: 0.4rem; }
.geo-asset-ticker { font-size: 0.8rem; color: var(--text-secondary); }
.geo-asset-badge { background: var(--violet-soft-bg); color: var(--violet); border: 1px solid var(--violet-soft-border); border-radius: 999px; padding: 0.15rem 0.6rem; font-size: 0.78rem; cursor: pointer; }
.geo-editor { position: absolute; top: 110%; left: 0; z-index: 20; width: 260px; background: var(--bg-card); border: 1px solid var(--border-strong); border-radius: 10px; padding: 0.85rem; box-shadow: var(--shadow-card-hover); }
.geo-editor-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.6rem; }
.geo-editor-close { background: none; border: none; font-size: 1.1rem; cursor: pointer; color: var(--text-secondary); }
.geo-editor-field { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.8rem; }
.geo-editor-field select, .geo-editor-row select, .geo-editor-row input { padding: 0.3rem; border: 1px solid var(--border); border-radius: 6px; background: var(--bg-soft); color: var(--text-primary); }
.geo-editor-row { display: flex; align-items: center; gap: 0.35rem; margin-bottom: 0.35rem; }
.geo-editor-row input { width: 56px; }
.geo-editor-add { background: none; border: 1px dashed var(--border-strong); border-radius: 6px; padding: 0.3rem; width: 100%; cursor: pointer; color: var(--text-secondary); font-size: 0.8rem; }
.geo-editor-toggle { background: none; border: none; color: var(--violet); cursor: pointer; font-size: 0.8rem; padding: 0.5rem 0; }
.geo-editor-actions { display: flex; justify-content: space-between; gap: 0.5rem; margin-top: 0.5rem; }
.geo-editor-actions button { padding: 0.35rem 0.7rem; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-soft); cursor: pointer; font-size: 0.8rem; }
.geo-editor-primary { background: var(--violet) !important; color: var(--violet-on) !important; border-color: var(--violet) !important; }
```

- [ ] **Step 4: Run the full test suite + build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 5: Manual verification**

Run: `npm run tauri dev` (or `npm run dev` for web). Open the Portfolio tab. Confirm: donut shows zones with %, map shades violet by zone, clicking a badge opens the editor, saving updates donut+map immediately, "Réinitialiser" reverts to default, reload persists the override.

- [ ] **Step 6: Commit**

```bash
git add src/pages/PortfolioPage.tsx src/pages/PortfolioPage.css
git commit -m "feat(portfolio): geographic origin section (donut + map + editor)"
```

---

## Self-Review Notes

- **Spec coverage:** zones/default table (T1), overrides (T2), aggregation (T3), dependency+atlas (T4), donut (T5), map (T6), editor (T7), placement+wiring (T8). All spec sections covered.
- **Type consistency:** `Zone`, `ZoneWeight` defined in T1 and reused verbatim in T2/T3/T5/T6/T7/T8. `GeoBreakdown`/`GeoSlice`/`GeoLine` defined in T3, consumed in T5/T6/T8. `resolveZones(ticker, overrides)` signature consistent across T1/T8. `loadOverrides/saveOverride/clearOverride` consistent T2/T8.
- **Map ISO matching risk:** `world-atlas@2` exposes numeric ids, not alpha-3. T6 reads `geo.properties.iso_a3` with a fallback to `geo.id`; if the atlas in use lacks `iso_a3`, the executing engineer must map numeric id → alpha-3 (add a small `id→iso3` table) — flagged here as the one runtime detail to verify during T8 manual check.
