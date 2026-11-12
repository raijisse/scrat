import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ApportsPoint } from "../../utils/growth";
import { useMoney } from "../../utils/money";
import { usePrivacy } from "../../PrivacyContext";
import { fmtDate } from "../../utils/format";
import { Money } from "../Money";
import { InfoTip } from "../ui/InfoTip";
import { axisLabel, chartGeometry, nearestIndex, timeTicks } from "./apportsGeometry";
import type { ChartEvent } from "./homeModel";
import "./ApportsChart.css";

/**
 * La courbe de l'accueil (règle d'honnêteté n° 4) : la valeur du patrimoine
 * au-dessus de l'escalier de ce qui y a été APPORTÉ (versements, capital
 * remboursé, comptes ajoutés). La bande entre les deux est la valorisation,
 * verte si elle est positive, rouge sinon. Les ajouts de comptes sont annotés
 * sur la courbe, parce qu'une marche n'est pas un gain.
 */
interface Props {
  series: ApportsPoint[];
  events?: ChartEvent[];
  /** Hauteur totale, étiquettes de dates comprises. */
  height?: number;
  /** Téléphone : axe plus étroit, repères trimestriels, pas d'annotation. */
  compact?: boolean;
  currency?: string;
  legend?: boolean;
}

const LAYOUT = {
  wide: { gutter: 56, xAxis: 30, inset: 8, top: 18 },
  compact: { gutter: 40, xAxis: 26, inset: 8, top: 14 },
};
const FALLBACK_WIDTH = 640; // jsdom, premier rendu

/** La couche « Apports », définie une fois derrière l.icône de la légende. */
const APPORTS_DEF = "Versements, capital remboursé et comptes ajoutés au suivi : ce que tu as mis, pas ce que ton argent a rapporté.";

export function ApportsChart({ series, events = [], height = 250, compact, currency, legend = true }: Props) {
  const money = useMoney();
  const { hidden } = usePrivacy();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const L = compact ? LAYOUT.compact : LAYOUT.wide;

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width) || FALLBACK_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const w = width || FALLBACK_WIDTH;
  const plotW = Math.max(40, w - L.gutter);
  const plotH = height - L.xAxis;
  const g = useMemo(() => chartGeometry(series, { width: plotW, height: plotH, inset: L.inset, top: L.top }), [series, plotW, plotH, L.inset, L.top]);
  const ticks = useMemo(
    () => (series.length >= 2 ? timeTicks(series[0].date, series[series.length - 1].date, plotW - L.inset, compact) : []),
    [series, plotW, L.inset, compact],
  );

  // Au toucher, l'info-bulle reste affichée jusqu'au prochain toucher ailleurs.
  useEffect(() => {
    if (active === null) return;
    const onDown = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [active]);

  if (!g) return null;
  const last = series.length - 1;
  const first = series[0];
  const end = series[last];
  const summary = `Évolution du patrimoine du ${fmtDate(first.date, "long")} au ${fmtDate(end.date, "long")} : de ${money(first.value, currency, { text: true })} à ${money(end.value, currency, { text: true })}, dont ${money(end.apports, currency, { text: true })} d'apports.`;

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setActive(nearestIndex(g.xs, e.clientX - rect.left));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, PageDown: -7, PageUp: 7 };
    if (e.key === "Escape") return setActive(null);
    if (e.key === "Home") return (e.preventDefault(), setActive(0));
    if (e.key === "End") return (e.preventDefault(), setActive(last));
    if (!(e.key in moves)) return;
    e.preventDefault();
    setActive((i) => Math.max(0, Math.min(last, (i ?? last) + moves[e.key])));
  };

  const shownEvents = compact ? [] : layoutEvents(events, g, plotW);
  const a = active !== null ? series[active] : null;

  return (
    <div className={compact ? "apc apc--compact" : "apc"}>
      <div
        ref={wrap}
        className="apc-plot"
        tabIndex={0}
        role="group"
        aria-roledescription="graphique"
        aria-label={`${summary} Flèches gauche et droite pour parcourir.`}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        <svg width={w} height={height} viewBox={`0 0 ${w} ${height}`} aria-hidden="true" focusable="false">
          <defs>
            <clipPath id={`${uid}-above-apports`}>
              <path d={g.aboveApports} />
            </clipPath>
            <clipPath id={`${uid}-above-value`}>
              <path d={g.aboveValue} />
            </clipPath>
          </defs>
          {g.scale.ticks.map((t) => {
            const y = g.yOf(t);
            if (y < 4 || y > plotH - 2) return null;
            return (
              <g key={t}>
                <line className="apc-grid" x1={0} x2={plotW} y1={y} y2={y} />
                {/* Masqué en mode confidentialité : l'échelle trahirait l'ordre de grandeur. */}
                {!hidden && (
                  <text className="apc-y" x={w} y={y + 4} textAnchor="end">
                    {axisLabel(t, g.scale.step)}
                  </text>
                )}
              </g>
            );
          })}
          <path className="apc-apports-area" d={g.apportsArea} />
          <path className="apc-band-gain" d={g.valueArea} clipPath={`url(#${uid}-above-apports)`} />
          <path className="apc-band-loss" d={g.apportsArea} clipPath={`url(#${uid}-above-value)`} />
          <path className="apc-apports-line" d={g.apportsLine} />
          <path className="apc-value-line" d={g.valueLine} />
          {shownEvents.map((ev) => (
            <g key={ev.date} className="apc-event">
              <line className="apc-ev-line" x1={ev.x} x2={ev.x} y1={ev.lineFrom} y2={ev.lineTo} />
              <circle className="apc-ev-dot" cx={ev.x} cy={ev.dotY} r={3} />
              <text className="apc-ev-label" x={ev.labelX} y={ev.dotY + 4} textAnchor={ev.anchor}>
                {ev.label}
              </text>
            </g>
          ))}
          <circle className="apc-end-halo" cx={g.xs[last]} cy={g.yValue[last]} r={7} />
          <circle className="apc-end" cx={g.xs[last]} cy={g.yValue[last]} r={4} />
          {ticks.map((t) => (
            <text key={t.date} className="apc-x" x={t.x} y={height - 6} textAnchor={t.anchor}>
              {t.label}
            </text>
          ))}
          {active !== null && (
            <g className="apc-cursor">
              <line x1={g.xs[active]} x2={g.xs[active]} y1={L.top - 6} y2={plotH} />
              <circle className="apc-cursor-apports" cx={g.xs[active]} cy={g.yApports[active]} r={3.5} />
              <circle className="apc-cursor-value" cx={g.xs[active]} cy={g.yValue[active]} r={4.5} />
            </g>
          )}
          <rect
            className="apc-hit"
            x={0}
            y={0}
            width={plotW}
            height={plotH}
            onPointerMove={pick}
            onPointerDown={pick}
            onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
          />
        </svg>
        {a && active !== null && (
          <div
            className={`apc-tip${g.xs[active] > plotW / 2 ? " apc-tip--left" : ""}`}
            style={{ left: g.xs[active] }}
            aria-live="polite"
          >
            <div className="apc-tip-date">{fmtDate(a.date, "long")}</div>
            <dl>
              <dt>Patrimoine</dt>
              <dd><Money value={a.value} currency={currency} /></dd>
              <dt>Apports</dt>
              <dd><Money value={a.apports} currency={currency} /></dd>
              <dt>Valorisation</dt>
              <dd><Money value={a.value - a.apports} currency={currency} signed tone="auto" /></dd>
            </dl>
          </div>
        )}
      </div>
      {legend && (
        <ul className="apc-legend">
          <li><i className="apc-sw apc-sw--line" aria-hidden="true" />Patrimoine net</li>
          <li>
            <i className="apc-sw apc-sw--apports" aria-hidden="true" />Apports <InfoTip label="Apports" text={APPORTS_DEF} />
          </li>
          <li><i className="apc-sw apc-sw--band" aria-hidden="true" />Valorisation</li>
        </ul>
      )}
    </div>
  );
}

interface PlacedEvent {
  date: string;
  label: string;
  x: number;
  dotY: number;
  lineFrom: number;
  lineTo: number;
  labelX: number;
  anchor: "start" | "end";
}

/** Point creux au-dessus de la courbe, tirets jusqu'à elle, libellé à côté ;
 *  sous la courbe quand la place manque en haut. Un libellé qui chevaucherait
 *  le précédent saute. */
function layoutEvents(events: ChartEvent[], g: NonNullable<ReturnType<typeof chartGeometry>>, plotW: number): PlacedEvent[] {
  const out: PlacedEvent[] = [];
  let lastRight = -Infinity;
  for (const ev of events) {
    const x = g.xOfDate(ev.date);
    if (x < 0 || x > plotW) continue;
    const i = nearestIndex(g.xs, x);
    const yCurve = Math.min(g.yValue[i], g.yApports[i]);
    const yLow = Math.max(g.yValue[i], g.yApports[i]);
    const width = ev.label.length * 6.2;
    const anchor = x + 9 + width > plotW ? "end" : "start";
    const left = anchor === "start" ? x : x - 9 - width;
    if (left < lastRight + 12) continue;
    // Le libellé passe au-dessus (ou au-dessous) de la courbe sur toute sa
    // largeur, pas seulement au point annoté : une marche plus loin le barrerait.
    let top = Infinity;
    let bottom = -Infinity;
    for (let k = 0; k < g.xs.length; k++) {
      if (g.xs[k] < left || g.xs[k] > left + width + 9) continue;
      top = Math.min(top, g.yValue[k], g.yApports[k]);
      bottom = Math.max(bottom, g.yValue[k], g.yApports[k]);
    }
    const aboveY = Math.min(yCurve - 48, top - 14);
    const belowY = Math.max(yLow + 40, bottom + 18);
    const above = aboveY >= 10;
    if (!above && belowY > g.yOf(g.scale.lo) - 6) continue; // aucune place lisible
    const dotY = above ? aboveY : belowY;
    lastRight = anchor === "start" ? x + 9 + width : x;
    out.push({
      ...ev,
      x,
      dotY,
      lineFrom: above ? dotY + 5 : yLow + 6,
      lineTo: above ? yCurve - 6 : dotY - 5,
      labelX: anchor === "start" ? x + 9 : x - 9,
      anchor,
    });
  }
  return out;
}
