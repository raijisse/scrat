import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ApportsPoint, LayeredPoint } from "../../utils/growth";
import { useMoney } from "../../utils/money";
import { usePrivacy } from "../../PrivacyContext";
import { fmtDate } from "../../utils/format";
import { Money } from "../Money";
import { WithInfo } from "../ui/InfoTip";
import { axisLabel, chartGeometry, layerGeometry, nearestIndex, spreadLabels, timeTicks } from "./apportsGeometry";
import type { ChartEvent } from "./homeModel";
import "./ApportsChart.css";
import { uiZoom } from "../../utils/appearance";

/**
 * La courbe de l'accueil (règle d'honnêteté n° 4) : la valeur du patrimoine
 * au-dessus de l'escalier de ce qui y a été APPORTÉ (versements, capital
 * remboursé, comptes ajoutés). La bande entre les deux est la valorisation,
 * verte si elle est positive, rouge sinon. Les ajouts de comptes sont annotés
 * sur la courbe, parce qu'une marche n'est pas un gain.
 *
 * Avec une série en couches (apportsSeries, accueil), les apports se lisent en
 * trois couches empilées sur la valeur de départ, aux couleurs de la barre du
 * héros : épargne versée, prêt remboursé, comptes ajoutés. Leurs noms sont
 * posés à droite à l'ordinateur ; la légende du dessous disparaît.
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
  /** Lecture au doigt partagée : l'indice pointé (null au relâché). Le héros
   *  de l'accueil suit la date pointée. */
  onActiveChange?: (index: number | null) => void;
  /** Faux : pas de bulle (le héros affiche déjà les valeurs) ; la date et la
   *  valeur restent annoncées aux lecteurs d'écran. */
  tip?: boolean;
}

const LAYOUT = {
  wide: { gutter: 56, xAxis: 30, inset: 8, top: 18 },
  compact: { gutter: 40, xAxis: 26, inset: 8, top: 14 },
};
/** Colonne des noms de couches, à droite de l'axe (ordinateur). */
const LABELS_W = 128;
const LAYER_NAMES = { valorisation: "Valorisation", ajoutes: "Comptes ajoutés", pret: "Prêt remboursé", epargne: "Épargne versée" } as const;
const FALLBACK_WIDTH = 640; // jsdom, premier rendu

/** La couche « Apports », définie une fois derrière l.icône de la légende. */
const APPORTS_DEF = "Versements, capital remboursé et comptes ajoutés au suivi : ce que tu as mis, pas ce que ton argent a rapporté.";

export function ApportsChart({ series, events = [], height = 250, compact, currency, legend = true, onActiveChange, tip = true }: Props) {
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
    // Largeur à l'écran ÷ zoom de la taille d'interface : la courbe se dessine en px CSS.
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width / uiZoom()) || FALLBACK_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const w = width || FALLBACK_WIDTH;
  const layered = series.length > 0 && "epargne" in series[0];
  const named = layered && !compact;
  const plotW = Math.max(40, w - L.gutter - (named ? LABELS_W : 0));
  const plotH = height - L.xAxis;
  const g = useMemo(() => chartGeometry(series, { width: plotW, height: plotH, inset: L.inset, top: L.top }), [series, plotW, plotH, L.inset, L.top]);
  const ticks = useMemo(
    () => (series.length >= 2 ? timeTicks(series[0].date, series[series.length - 1].date, plotW - L.inset, compact) : []),
    [series, plotW, L.inset, compact],
  );

  const onActiveRef = useRef(onActiveChange);
  onActiveRef.current = onActiveChange;
  useEffect(() => {
    onActiveRef.current?.(active);
  }, [active]);

  // Au toucher, l'info-bulle reste affichée jusqu'au prochain toucher ailleurs.
  useEffect(() => {
    if (active === null) return;
    const onDown = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [active]);

  const layers = g && layered ? layerGeometry(series, g, plotH) : null;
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
  const al = a && layered ? (a as LayeredPoint) : null;
  const axisX = named ? plotW + L.gutter - 4 : w;
  const labels = layers && named ? layerLabels(layers.ends, L.top, plotH - 4) : [];
  const startLabel = layers && (
    <text className="apc-start" x={8} y={Math.min(plotH - 8, layers.yStart + 16)}>
      {fmtDate(first.date, "court")}
      {!hidden && ` · ${money(first.value, currency, { text: true })}`}
    </text>
  );

  return (
    <div className={["apc", compact && "apc--compact", layered && "apc--layered"].filter(Boolean).join(" ")}>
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
                  <text className="apc-y" x={axisX} y={y + 4} textAnchor="end">
                    {axisLabel(t, g.scale.step)}
                  </text>
                )}
              </g>
            );
          })}
          {layers ? (
            <>
              <defs>
                <pattern id={`${uid}-hatch`} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect className="apc-hatch-bg" width={6} height={6} />
                  <line className="apc-hatch-line" x1={0} y1={0} x2={0} y2={6} />
                </pattern>
              </defs>
              <path className="apc-l-base" d={layers.base} />
              <path className="apc-l-epargne" d={layers.epargne} />
              <path className="apc-l-pret" d={layers.pret} />
              <path className="apc-l-ajoutes" d={layers.ajoutes} fill={`url(#${uid}-hatch)`} />
              <path className="apc-band-gain apc-band-gain--solid" d={g.valueArea} clipPath={`url(#${uid}-above-apports)`} />
              <path className="apc-band-loss apc-band-loss--solid" d={g.apportsArea} clipPath={`url(#${uid}-above-value)`} />
              <line className="apc-start-line" x1={0} x2={g.xs[last]} y1={layers.yStart} y2={layers.yStart} />
              {startLabel}
              <path className="apc-value-line apc-value-line--ink" d={g.valueLine} />
            </>
          ) : (
            <>
              <path className="apc-apports-area" d={g.apportsArea} />
              <path className="apc-band-gain" d={g.valueArea} clipPath={`url(#${uid}-above-apports)`} />
              <path className="apc-band-loss" d={g.apportsArea} clipPath={`url(#${uid}-above-value)`} />
              <path className="apc-apports-line" d={g.apportsLine} />
              <path className="apc-value-line" d={g.valueLine} />
            </>
          )}
          {labels.map((lb) => (
            <text key={lb.key} className="apc-lab" x={w} y={lb.y + 4} textAnchor="end">
              {LAYER_NAMES[lb.key]}
            </text>
          ))}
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
        {a && active !== null && !tip && (
          <div className="sr-only" aria-live="polite">
            {fmtDate(a.date, "long")} : {money(a.value, currency, { text: true })}
          </div>
        )}
        {a && active !== null && tip && (
          <div
            className={`apc-tip${g.xs[active] > plotW / 2 ? " apc-tip--left" : ""}`}
            style={{ left: g.xs[active] }}
            aria-live="polite"
          >
            <div className="apc-tip-date">{fmtDate(a.date, "long")}</div>
            {al ? (
              <dl>
                <dt>Patrimoine</dt>
                <dd><Money value={al.value} currency={currency} /></dd>
                <dt>Épargne versée</dt>
                <dd><Money value={al.epargne} currency={currency} signed /></dd>
                {al.pret !== 0 && <><dt>Prêt remboursé</dt><dd><Money value={al.pret} currency={currency} signed /></dd></>}
                {al.ajoutes !== 0 && <><dt>Comptes ajoutés</dt><dd><Money value={al.ajoutes} currency={currency} signed /></dd></>}
                <dt>Valorisation</dt>
                <dd><Money value={al.value - al.apports} currency={currency} signed tone="auto" /></dd>
              </dl>
            ) : (
              <dl>
                <dt>Patrimoine</dt>
                <dd><Money value={a.value} currency={currency} /></dd>
                <dt>Apports</dt>
                <dd><Money value={a.apports} currency={currency} /></dd>
                <dt>Valorisation</dt>
                <dd><Money value={a.value - a.apports} currency={currency} signed tone="auto" /></dd>
              </dl>
            )}
          </div>
        )}
      </div>
      {legend && !layered && (
        <ul className="apc-legend">
          <li><i className="apc-sw apc-sw--line" aria-hidden="true" />Patrimoine</li>
          <li>
            <i className="apc-sw apc-sw--apports" aria-hidden="true" /><WithInfo info={APPORTS_DEF}>Apports</WithInfo>
          </li>
          <li><i className="apc-sw apc-sw--band" aria-hidden="true" />Valorisation</li>
        </ul>
      )}
    </div>
  );
}

/** Le nom de chaque couche visible, à hauteur de son milieu au dernier point,
 *  écartés pour ne pas se chevaucher. Une couche vide (aucun prêt) n'a pas de
 *  nom. */
function layerLabels(
  ends: NonNullable<ReturnType<typeof layerGeometry>>["ends"],
  lo: number,
  hi: number,
): { key: keyof typeof LAYER_NAMES; y: number }[] {
  const keys = (Object.keys(LAYER_NAMES) as (keyof typeof LAYER_NAMES)[]).filter((k) => Math.abs(ends[k].top - ends[k].bottom) >= 1);
  const items = keys.map((k) => ({ key: k, y: (ends[k].top + ends[k].bottom) / 2 })).sort((x, y) => x.y - y.y);
  const ys = spreadLabels(items.map((i) => i.y), 16, lo, hi);
  return items.map((it, i) => ({ key: it.key, y: ys[i] }));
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
