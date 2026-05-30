# Portfolio Geographic Breakdown — Design Spec

Display the geographic origin of the portfolio in the Portfolio tab, as a donut chart plus a violet-shaded world map, with a simple in-app editor to assign zones to each asset.

## Problem

The Portfolio tab shows per-line value and gain/loss but gives no sense of *where* the money is exposed geographically. Yahoo Finance does not expose a clean geographic breakdown for ETFs (the dominant holding type here), and the crate in use (`yahoo_finance_api` v2) only covers quotes/search/history — not the `quoteSummary` modules where any country data would live. So geography cannot be derived automatically and reliably.

## Solution

A hand-maintained reference table maps each ticker to a weighted set of geographic **zones**. The portfolio's geographic exposure is computed by weighting each line's market value by its ticker's zone breakdown. Two views render the result — a donut and a world map — and a small in-app editor lets the user assign/override zones per asset.

The current holdings make this tractable: 7 of 8 lines are mono-zone; only `WPEA.PA` (MSCI World) and `PAEEM.PA` (MSCI Emerging Markets) need multiple weighted zones.

### Zones

Everything is modeled at a single grain: the macro **zone**. The donut groups by zone; the map colors each country by the zone it belongs to. There is no separate "region" layer (an earlier idea, dropped — the desired granularity is already expressed as distinct zones).

```typescript
type Zone =
  | "Amérique du Nord" | "Amérique latine" | "Europe"
  | "Chine" | "Japon" | "Reste de l'Asie" | "Reste du monde"
  | "Non classé";
```

`ZONE_TO_COUNTRIES: Record<Zone, string[]>` maps each zone to its ISO-3166 country codes for map fill (`Non classé` → none).

### Data Model

A `ZoneWeight` is `{ zone: Zone; weight: number }`; per ticker the weights sum to 1.

**Default table** — `src/utils/tickerGeo.ts` (hand-maintained, in code):

```typescript
const DEFAULT_TICKER_GEO: Record<string, ZoneWeight[]> = { /* seed below */ };
```

| Ticker | Default zones |
|--------|---------------|
| `ESE.PA` (S&P 500) | Amérique du Nord 100% |
| `EUEAA.XC` (Euro Stoxx 50) | Europe 100% |
| `SEL.PA` (Stoxx Europe Sel. Div.) | Europe 100% |
| `DG.PA` / `SAN.PA` / `BNP.PA` (FR stocks) | Europe 100% |
| `WPEA.PA` (MSCI World) | Amérique du Nord 70%, Europe 18%, Japon 6%, Reste de l'Asie 6% |
| `PAEEM.PA` (MSCI EM) | Chine 26%, Reste de l'Asie 55%, Amérique latine 8%, Reste du monde 11% |

Note: `PAEEM.PA` is a synthetic (swap) PEA ETF replicating MSCI Emerging Markets; weights reflect the *replicated index* exposure. Values are approximate and user-editable.

**User overrides** — `localStorage`, key `scrat:tickerGeoOverrides`, shape `Record<ticker, ZoneWeight[]>`. Per-device, frontend-only (no Rust). Helpers in `src/utils/geoOverrides.ts`: `loadOverrides()`, `saveOverride(ticker, weights)`, `clearOverride(ticker)`.

**Resolver** — `resolveTickerGeo(ticker)`: override if present, else default table, else `[{ zone: "Non classé", weight: 1 }]`.

### Computation — `computeGeoBreakdown` (pure, tested)

```typescript
interface GeoSlice { zone: Zone; value: number; pct: number; }
interface GeoBreakdown { byZone: GeoSlice[]; total: number; unclassified: number; }

function computeGeoBreakdown(
  lines: { ticker: string; marketValue: number | null; shares: number; avgCost: number }[],
  resolve: (ticker: string) => ZoneWeight[],
): GeoBreakdown
```

- Per line, use `marketValue` (fallback `shares * avgCost` when no quote).
- Resolve the ticker's zone weights and distribute the line value across zones.
- Accumulate per zone; compute `pct` against grand total; sort descending.
- Expose `unclassified` (value sitting in `Non classé`) so the UI can nudge the user to tag those assets.

Lives in `src/utils/geo.ts`. Unit-tested in `src/utils/__tests__/geo.test.ts`: mono-zone, multi-zone weighting, missing-quote fallback, unknown ticker → Non classé, override beats default, empty portfolio. `resolve` is injected so tests don't touch `localStorage`.

### Donut — `GeoDonut` component (recharts, already a dependency)

`PieChart` + `Pie` with `innerRadius`, fed `byZone`. Palette = stepped shades of `--violet`; `Non classé` renders grey. Legend lists each zone with `%` and formatted amount (`formatCurrency`). A soft inline hint appears when `unclassified > 0`.

### World Map — `GeoMap` component (`react-simple-maps` + topojson world atlas)

- Each country path is filled with `--violet` at opacity proportional to the `%` of the zone it belongs to (via `ZONE_TO_COUNTRIES`); countries with no exposure keep the neutral background. China and Japan are their own zones, so they read distinctly.
- Hover tooltip shows the country's zone and `%`.
- New dependency: `react-simple-maps` (+ a static topojson world-110m atlas committed under `public/`). **Risk:** React 19 peer-dependency compatibility — verify on install; if it fails, fall back to a direct SVG render using `d3-geo` + the same topojson.

### Zone Editor — `GeoZoneEditor` component

A small editor to assign/override zones for one asset.

- **Entry point:** in the new geographic section, each holding is listed with its current zone(s) as a clickable violet badge; clicking opens the editor (popover or small modal) for that ticker.
- **Simple mode (default):** a single dropdown — "Cet actif = [zone]" — covering the mono-zone case (90% of holdings) in one choice.
- **Advanced mode:** a "Répartir sur plusieurs zones" link expands rows of `zone : %`; the form validates that weights sum to 100% (with a normalize-on-save fallback). Pre-filled from the current resolved breakdown (so editing World/Émergents starts from the defaults).
- **Actions:** Save → `saveOverride`; "Réinitialiser" → `clearOverride` (revert to default table); changes re-render donut + map immediately.
- Overrides are keyed by ticker and shared across all accounts/profiles on that device.

### Placement

In `src/pages/PortfolioPage.tsx`, a new "Origine géographique" section between the existing `portfolio-summary` and `portfolio-table-wrap`: donut + map side by side on wide screens, stacked on narrow/mobile (the page is shared by desktop and web builds), plus the editable holdings list. Styles in `PortfolioPage.css`, theme CSS variables only.

### Files Changed

| File | Change |
|------|--------|
| `src/utils/tickerGeo.ts` | New: `Zone`, `DEFAULT_TICKER_GEO`, `ZONE_TO_COUNTRIES`, `resolveTickerGeo` |
| `src/utils/geoOverrides.ts` | New: localStorage load/save/clear overrides |
| `src/utils/geo.ts` | New: `computeGeoBreakdown` pure function |
| `src/utils/__tests__/geo.test.ts` | New: unit tests |
| `src/components/GeoDonut.tsx` | New: recharts donut |
| `src/components/GeoMap.tsx` | New: world map |
| `src/components/GeoZoneEditor.tsx` | New: per-asset zone editor |
| `src/pages/PortfolioPage.tsx` | Add geographic section + editable holdings list |
| `src/pages/PortfolioPage.css` | Layout + donut/map/editor styles |
| `public/world-110m.json` | New: static topojson atlas |
| `package.json` | Add `react-simple-maps` (+ `d3-geo` if fallback) |

## Out of Scope

- Backend / Rust changes — feature is frontend-only.
- Cross-device sync of overrides — they live in `localStorage` (per device). The static iCloud `dashboard.html` (iPhone view) is unchanged.
- Automatic geo data from Yahoo or any external API — defaults are hand-maintained by design.
- Revenue-based geographic exposure for individual stocks (index/HQ proxy is used).
- Reordering or renaming zones from the UI (the `Zone` set is fixed in code).
