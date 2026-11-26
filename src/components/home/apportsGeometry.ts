import { fmtNumber, NNBSP } from "../../utils/format";
import type { ApportsPoint, LayeredPoint } from "../../utils/growth";

/**
 * Géométrie de la courbe « valeur + apports » (SVG fait main, sans recharts :
 * bande gain/perte par découpe, escalier des apports, annotations). Fonctions
 * pures, testées ; le composant ne fait que poser les tracés.
 */

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function dayNum(iso: string): number {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
}

function isoOf(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

// ─── Axe des montants ────────────────────────────────────────────────────────

export interface YScale {
  lo: number;
  hi: number;
  step: number;
  ticks: number[];
}

/** Pas « rond » (1, 2, 2,5, 5 × 10ⁿ) pour environ `target` graduations. */
export function niceStep(range: number, target = 3): number {
  if (!(range > 0)) return 1;
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

/** Écart minimal du domaine, en part du plus grand montant : sur un mois,
 *  −380 € sur 251 000 € ne doit pas remplir le graphe (audit ux-m12). */
const MIN_SPAN_RATIO = 0.04;

/** Domaine resserré autour des données (avec une marge), jamais plus serré
 *  que MIN_SPAN_RATIO, et graduations rondes à l'intérieur. */
export function yScale(values: number[], target = 3): YScale {
  const finite = values.filter(Number.isFinite);
  let min = finite.length ? Math.min(...finite) : 0;
  let max = finite.length ? Math.max(...finite) : 1;
  const minSpan = Math.max(1, Math.max(Math.abs(min), Math.abs(max)) * MIN_SPAN_RATIO);
  if (max - min < minSpan) {
    const grow = (minSpan - (max - min)) / 2;
    min -= grow;
    max += grow;
  }
  const pad = (max - min) * 0.06;
  const lo = min - pad;
  const hi = max + pad;
  const step = niceStep(max - min, target);
  const ticks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
  return { lo, hi, step, ticks };
}

function decimalsFor(step: number, unit: number): number {
  const r = step / unit;
  return Number.isInteger(r) ? 0 : Number.isInteger(r * 10) ? 1 : 2;
}

/** « 200 k », « 1,25 M », « 750 » : discret, aligné sur le pas. */
export function axisLabel(v: number, step: number): string {
  if (step >= 1e6 || Math.abs(v) >= 1e7) return `${fmtNumber(v / 1e6, { decimals: decimalsFor(step, 1e6) })}${NNBSP}M`;
  if (step >= 1000) return `${fmtNumber(v / 1e3, { decimals: decimalsFor(step, 1e3) })}${NNBSP}k`;
  return fmtNumber(v, { decimals: decimalsFor(step, 1) });
}

// ─── Axe du temps ────────────────────────────────────────────────────────────

export interface TimeTick {
  date: string;
  x: number;
  label: string;
  anchor: "start" | "middle" | "end";
}

/**
 * Repères de temps : hebdomadaires sur un mois, mensuels sur une année
 * (trimestriels en compact), plus espacés au-delà ; l'année s'ajoute en
 * janvier quand la fenêtre change d'année. Les repères trop serrés sautent.
 */
export function timeTicks(from: string, to: string, width: number, compact = false): TimeTick[] {
  const d0 = dayNum(from);
  const d1 = dayNum(to);
  const span = Math.max(1, d1 - d0);
  const xOf = (d: number) => ((d - d0) / span) * width;
  const crossesYear = from.slice(0, 4) !== to.slice(0, 4);
  const candidates: { date: string; label: string }[] = [];

  if (span <= 45) {
    for (let d = d0; d <= d1; d += 7) {
      const iso = isoOf(d);
      candidates.push({ date: iso, label: `${+iso.slice(8, 10)} ${MONTHS_SHORT[+iso.slice(5, 7) - 1]}` });
    }
  } else {
    const step = span <= 130 ? 1 : span <= 400 ? (compact ? 3 : 1) : span <= 800 ? (compact ? 6 : 3) : span <= 1500 ? (compact ? 12 : 6) : 12;
    let y = +from.slice(0, 4);
    let m = +from.slice(5, 7) - 1;
    // Le 1er du mois suivant le début, sauf si la fenêtre démarre un 1er.
    if (from.slice(8) !== "01") m += 1;
    for (;;) {
      y += Math.floor(m / 12);
      m = ((m % 12) + 12) % 12;
      const iso = `${y}-${String(m + 1).padStart(2, "0")}-01`;
      if (iso > to) break;
      if (m % step === 0) {
        // L'année sur le 1er repère aussi : « avr. 25 … janv. 26 ».
        const withYear = crossesYear && (m === 0 || step >= 6 || candidates.length === 0);
        candidates.push({ date: iso, label: `${MONTHS_SHORT[m]}${withYear ? ` ${String(y).slice(2)}` : ""}` });
      }
      m += 1;
    }
  }

  // Largeur estimée d'une étiquette (mono 11 px) : un repère qui chevaucherait
  // le précédent saute, le premier (calé à gauche) compris.
  const charW = 6.6;
  const minGap = compact ? 40 : 46;
  const out: TimeTick[] = [];
  let prevRight = -Infinity;
  for (const c of candidates) {
    const x = xOf(dayNum(c.date));
    const anchor = x < 14 ? "start" : "middle";
    const w = c.label.length * charW;
    const left = anchor === "start" ? x : x - w / 2;
    if (out.length && (x - out[out.length - 1].x < minGap || left < prevRight + 8)) continue;
    if (width - x < 14) continue; // collé au bord droit : illisible sous le point final
    out.push({ ...c, x, anchor });
    prevRight = anchor === "start" ? x + w : x + w / 2;
  }
  return out;
}

// ─── Tracés ──────────────────────────────────────────────────────────────────

export interface ChartBox {
  /** Largeur de la zone tracée (hors étiquettes Y). */
  width: number;
  /** Hauteur de la zone tracée (hors étiquettes X). */
  height: number;
  /** Retrait à droite du dernier point (place du halo). */
  inset: number;
  /** Retrait en haut (point final, annotations). */
  top: number;
}

export interface ChartGeometry {
  xs: number[];
  yValue: number[];
  yApports: number[];
  scale: YScale;
  yOf: (v: number) => number;
  xOfDate: (iso: string) => number;
  valueLine: string;
  apportsLine: string;
  /** Aire sous l'escalier des apports. */
  apportsArea: string;
  /** Aire sous la courbe de valeur. */
  valueArea: string;
  /** Tout ce qui est au-dessus de l'escalier des apports. */
  aboveApports: string;
  /** Tout ce qui est au-dessus de la courbe de valeur. */
  aboveValue: string;
}

const f = (n: number) => (Math.round(n * 10) / 10).toString();

function poly(points: [number, number][]): string {
  return points.map(([x, y]) => `${f(x)},${f(y)}`).join(" L");
}

/**
 * Les tracés d'une série. La bande de valorisation se dessine par découpe :
 * l'aire sous la valeur, limitée à ce qui dépasse les apports, est verte ;
 * l'aire sous les apports, limitée à ce qui dépasse la valeur, est rouge.
 */
export function chartGeometry(series: ApportsPoint[], box: ChartBox): ChartGeometry | null {
  if (series.length < 2) return null;
  // Courbe en couches : l'échelle couvre aussi le départ et chaque frontière
  // (un retrait fait passer la couche d'épargne sous le départ).
  const start = series[0].value;
  const values = series.flatMap((p) =>
    isLayered(p) ? [p.value, p.apports, start, start + p.epargne, start + p.epargne + p.pret] : [p.value, p.apports],
  );
  // Sous le départ, une marge : la couche de base porte l'étiquette « 1er janv.
  // 2026 · 266 258 € » sans qu'elle chevauche l'épargne.
  if (isLayered(series[0])) {
    const lo = Math.min(...values);
    values.push(lo - (Math.max(...values) - lo) * 0.22);
  }
  const scale = yScale(values);
  const plotW = box.width - box.inset;
  const d0 = dayNum(series[0].date);
  const span = Math.max(1, dayNum(series[series.length - 1].date) - d0);
  const xOfDate = (iso: string) => ((dayNum(iso) - d0) / span) * plotW;
  const yOf = (v: number) => box.top + (1 - (v - scale.lo) / (scale.hi - scale.lo)) * (box.height - box.top);
  const xs = series.map((p) => xOfDate(p.date));
  const yValue = series.map((p) => yOf(p.value));
  const yApports = series.map((p) => yOf(p.apports));

  const valuePts: [number, number][] = xs.map((x, i) => [x, yValue[i]]);
  // Escalier « après » : l'apport saute le jour même où il est versé.
  const stepPts: [number, number][] = [[xs[0], yApports[0]]];
  for (let i = 1; i < xs.length; i++) {
    stepPts.push([xs[i], yApports[i - 1]], [xs[i], yApports[i]]);
  }
  const x0 = xs[0];
  const xn = xs[xs.length - 1];
  const bottom = box.height;
  const rev = (pts: [number, number][]) => [...pts].reverse();

  return {
    xs,
    yValue,
    yApports,
    scale,
    yOf,
    xOfDate,
    valueLine: `M${poly(valuePts)}`,
    apportsLine: `M${poly(stepPts)}`,
    apportsArea: `M${poly(stepPts)} L${f(xn)},${f(bottom)} L${f(x0)},${f(bottom)} Z`,
    valueArea: `M${poly(valuePts)} L${f(xn)},${f(bottom)} L${f(x0)},${f(bottom)} Z`,
    aboveApports: `M${f(x0 - 1)},-20 L${f(xn + 1)},-20 L${poly(rev(stepPts))} Z`,
    aboveValue: `M${f(x0 - 1)},-20 L${f(xn + 1)},-20 L${poly(rev(valuePts))} Z`,
  };
}

/** Indice du point le plus proche d'une abscisse (xs croissants). */
export function nearestIndex(xs: number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  return Math.abs(xs[hi] - x) < Math.abs(xs[lo] - x) ? hi : lo;
}

// ─── Couches de l'accueil ────────────────────────────────────────────────────

const isLayered = (p: ApportsPoint): p is LayeredPoint => "epargne" in p;

type LayerKey = "epargne" | "pret" | "ajoutes" | "valorisation";

export interface LayerGeometry {
  /** Ordonnée de la valeur de départ. */
  yStart: number;
  /** Sous le départ : ce qu'il y avait déjà. */
  base: string;
  epargne: string;
  pret: string;
  ajoutes: string;
  /** Bas et haut de chaque couche au dernier point, pour les libellés. */
  ends: Record<LayerKey, { top: number; bottom: number }>;
}

/** Escalier « après » d'une frontière : elle saute le jour du flux. */
function steps(xs: number[], ys: number[]): [number, number][] {
  const pts: [number, number][] = [[xs[0], ys[0]]];
  for (let i = 1; i < xs.length; i++) pts.push([xs[i], ys[i - 1]], [xs[i], ys[i]]);
  return pts;
}

/**
 * Les couches de la courbe de l'accueil, empilées sur la valeur de départ :
 * épargne versée, prêt remboursé, comptes ajoutés. Au-dessus, la bande de
 * valorisation (chartGeometry) jusqu'à la valeur. null sans couches.
 */
export function layerGeometry(series: ApportsPoint[], g: ChartGeometry, bottom: number): LayerGeometry | null {
  if (series.length < 2 || !series.every(isLayered)) return null;
  const pts = series as LayeredPoint[];
  const start = pts[0].value;
  const b0 = pts.map(() => g.yOf(start));
  const b1 = pts.map((p) => g.yOf(start + p.epargne));
  const b2 = pts.map((p) => g.yOf(start + p.epargne + p.pret));
  const b3 = g.yApports;
  const between = (lo: number[], hi: number[]) => {
    const up = steps(g.xs, hi);
    const down = steps(g.xs, lo).reverse();
    return `M${poly(up)} L${poly(down)} Z`;
  };
  const x0 = g.xs[0];
  const xn = g.xs[g.xs.length - 1];
  const n = pts.length - 1;
  return {
    yStart: b0[0],
    base: `M${f(x0)},${f(b0[0])} L${f(xn)},${f(b0[0])} L${f(xn)},${f(bottom)} L${f(x0)},${f(bottom)} Z`,
    epargne: between(b0, b1),
    pret: between(b1, b2),
    ajoutes: between(b2, b3),
    ends: {
      epargne: { bottom: b0[n], top: b1[n] },
      pret: { bottom: b1[n], top: b2[n] },
      ajoutes: { bottom: b2[n], top: b3[n] },
      valorisation: { bottom: b3[n], top: g.yValue[n] },
    },
  };
}

/** Écarte des libellés (ordonnées croissantes) d'au moins `gap`, sans sortir
 *  de [lo, hi] : on pousse vers le bas, puis on remonte ce qui dépasse. */
export function spreadLabels(ys: number[], gap: number, lo: number, hi: number): number[] {
  const out = ys.map((y) => Math.min(hi, Math.max(lo, y)));
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap);
  if (out.length && out[out.length - 1] > hi) {
    out[out.length - 1] = hi;
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - gap);
  }
  return out;
}
