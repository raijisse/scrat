import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { ApportsPoint } from "../../utils/growth";
import { Money } from "../ui";
import { usePrivacy } from "../../PrivacyContext";
import { fmtDate } from "../../utils/format";
import "./AccountChart.css";

/**
 * Courbe d'un compte (spec §0.4) : la valeur en trait violet au-dessus de
 * l'aire en escalier du « versé net » ; la bande entre les deux est la
 * plus-value, verte quand la valeur dépasse le versé, rouge sinon. SVG pur
 * (rendu sans moteur de graphe, testable et capturable sans attente).
 */

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const DAY = 86_400_000;
const toT = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** Graduations « rondes » couvrant [lo, hi] (4 à 6 pas). */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}

/** Décimales (0 à 2) qui écrivent `x` exactement : 2,5 → 1 ; 20 → 0. */
function decimalsOf(x: number): number {
  for (let d = 0; d < 2; d++) if (Math.abs(Math.round(x * 10 ** d) - x * 10 ** d) < 1e-9) return d;
  return 2;
}

/** « 25 k », « 1,2 M », « 800 ». Avec le pas des graduations, autant de
 *  décimales qu'il en faut pour que deux graduations voisines ne se lisent
 *  pas pareil (17 500 avec un pas de 500 : « 17,5 k », pas « 18 k »). */
export function shortAmount(v: number, step?: number): string {
  const a = Math.abs(v);
  const digits = (unit: number, fallback: number) => (step ? decimalsOf(step / unit) : fallback);
  if (a >= 1e6) return `${(v / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: digits(1e6, 1) })} M`;
  if (a >= 1e3) return `${(v / 1e3).toLocaleString("fr-FR", { maximumFractionDigits: digits(1e3, a >= 1e4 ? 0 : 1) })} k`;
  return v.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
}

/** Débuts de mois entre deux dates, espacés pour tenir en ~6 étiquettes. */
function monthTicks(t0: number, t1: number, max: number): { t: number; label: string }[] {
  const d0 = new Date(t0);
  let y = d0.getUTCFullYear();
  let m = d0.getUTCMonth() + (d0.getUTCDate() > 1 ? 1 : 0);
  const all: { t: number; y: number; m: number }[] = [];
  for (;;) {
    y += Math.floor(m / 12);
    m %= 12;
    const t = Date.UTC(y, m, 1);
    if (t > t1) break;
    all.push({ t, y, m });
    m += 1;
  }
  const step = Math.max(1, Math.ceil(all.length / max));
  return all
    .filter((_, i) => i % step === 0)
    .map((x, i) => ({ t: x.t, label: x.m === 0 || i === 0 ? `${MONTHS[x.m]} ${String(x.y).slice(2)}` : MONTHS[x.m] }));
}

interface Props {
  series: ApportsPoint[];
  currency: string;
  height?: number;
  /** Libellé de la couche du bas (« Versé net »). */
  apportsLabel?: string;
  /** Nom de la bande valeur − versé : « Plus-value », « Intérêts » pour un livret. */
  gainLabel?: string;
}

export function AccountChart({ series, currency, height = 240, apportsLabel = "Versé net", gainLabel = "Plus-value" }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/:/g, "");
  // Mode confidentialité : pas d'échelle de montants (les graduations les trahissent).
  const { hidden } = usePrivacy();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth || 640);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (series.length < 2) return null;
  const padL = 0;
  const padR = 44;
  const padT = 10;
  const padB = 26;
  const iw = Math.max(10, width - padL - padR);
  const ih = height - padT - padB;
  const t0 = toT(series[0].date);
  const t1 = toT(series[series.length - 1].date);
  const span = Math.max(DAY, t1 - t0);
  const vals = series.flatMap((p) => [p.value, p.apports]);
  const ticks = niceTicks(Math.min(0, ...vals) < 0 ? Math.min(...vals) : Math.min(...vals) * 0.96, Math.max(...vals) * 1.02);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const tickStep = ticks.length > 1 ? ticks[1] - ticks[0] : undefined;
  const x = (iso: string) => padL + ((toT(iso) - t0) / span) * iw;
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo || 1)) * ih;
  const bottom = padT + ih;

  const line = series.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  // Escalier : le versé ne bouge qu'à une saisie.
  let step = `M${x(series[0].date).toFixed(1)},${y(series[0].apports).toFixed(1)}`;
  for (let i = 1; i < series.length; i++) {
    const xi = x(series[i].date).toFixed(1);
    step += `H${xi}`;
    if (series[i].apports !== series[i - 1].apports) step += `V${y(series[i].apports).toFixed(1)}`;
  }
  const xEnd = x(series[series.length - 1].date).toFixed(1);
  const xStart = x(series[0].date).toFixed(1);
  const area = `${step}V${bottom}H${xStart}Z`;
  // Bande : valeur à l'aller, escalier inversé au retour ; découpée en gain
  // (au-dessus du versé) et perte (en dessous).
  let back = "";
  for (let i = series.length - 1; i >= 1; i--) {
    back += `L${x(series[i].date).toFixed(1)},${y(series[i].apports).toFixed(1)}L${x(series[i - 1].date).toFixed(1)},${y(series[i].apports).toFixed(1)}`;
  }
  const band = `${line}${back}L${xStart},${y(series[0].apports).toFixed(1)}Z`;
  const above = `${step}V${padT}H${xStart}Z`;
  const below = `${step}V${bottom}H${xStart}Z`;
  const months = monthTicks(t0, t1, width < 480 ? 4 : 7);

  const last = series[series.length - 1];
  const h = hover != null ? series[hover] : null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const t = t0 + ((px - padL) / iw) * span;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < series.length; i++) {
      const d = Math.abs(toT(series[i].date) - t);
      if (d < bestD) { bestD = d; best = i; }
    }
    setHover(best);
  };

  return (
    <div className="acct-chart" ref={box} style={{ height }}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`Évolution de la valeur et du ${apportsLabel.toLowerCase()} du ${fmtDate(series[0].date)} au ${fmtDate(last.date)}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id={`${uid}-a`}><path d={above} /></clipPath>
          <clipPath id={`${uid}-b`}><path d={below} /></clipPath>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line className="acct-chart-grid" x1={padL} x2={padL + iw} y1={y(v)} y2={y(v)} />
            {!hidden && <text className="acct-chart-ylab" x={padL + iw + 8} y={y(v) + 4}>{shortAmount(v, tickStep)}</text>}
          </g>
        ))}
        <path className="acct-chart-area" d={area} />
        <path className="acct-chart-gain" d={band} clipPath={`url(#${uid}-a)`} />
        <path className="acct-chart-loss" d={band} clipPath={`url(#${uid}-b)`} />
        <path className="acct-chart-step" d={step} />
        <path className="acct-chart-line" d={line} />
        <circle className="acct-chart-halo" cx={xEnd} cy={y(last.value)} r={7} />
        <circle className="acct-chart-dot" cx={xEnd} cy={y(last.value)} r={4} />
        {months.map((m) => {
          const mx = padL + ((m.t - t0) / span) * iw;
          return <text key={m.t} className="acct-chart-xlab" x={Math.min(mx, padL + iw - 24)} y={height - 6}>{m.label}</text>;
        })}
        {h && (
          <g>
            <line className="acct-chart-cursor" x1={x(h.date)} x2={x(h.date)} y1={padT} y2={bottom} />
            <circle className="acct-chart-dot" cx={x(h.date)} cy={y(h.value)} r={4} />
          </g>
        )}
      </svg>
      {h && (
        <div className="acct-chart-tip" style={{ left: Math.min(Math.max(x(h.date) - 90, 0), width - 190) }} role="status">
          <div className="acct-chart-tip-date">{fmtDate(h.date)}</div>
          <div><span>Valeur</span><Money value={h.value} currency={currency} /></div>
          <div><span>{apportsLabel}</span><Money value={h.apports} currency={currency} /></div>
          <div><span>{gainLabel}</span><Money value={h.value - h.apports} currency={currency} signed tone="auto" /></div>
        </div>
      )}
    </div>
  );
}
