import { useId, useLayoutEffect, useRef, type RefObject } from "react";
import {
  ComposedChart,
  Area,
  Line,
  ReferenceDot,
  ReferenceLine,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useMoney } from "../utils/money";
import { usePrivacy } from "../PrivacyContext";
import { EASE, ROUTE_MS } from "../motion";
import "./NetWorthAreaChart.css";

import type { NetWorthPoint } from "../utils/chartSeries";
export type { NetWorthPoint };

interface Props {
  data: NetWorthPoint[];
  currency: string;
  height?: number;
  /** Background mode: no axis, fills its container (hero usage). */
  background?: boolean;
  /** Étiquettes de valeur à droite, en mono (« 200 k ») — page Objectifs. */
  axisY?: boolean;
  /** Cible de l'objectif long terme : une ligne pointillée, et le point daté
   *  (`at`, `label` : « juin 2028 ») où la projection l'atteint. */
  target?: { value: number; at?: number; label?: string };
}

/** Domaine Y ajusté aux données (± 0,5 %), la cible toujours dedans. */
export function fittedDomain(target?: number): [(min: number) => number, (max: number) => number] {
  return [
    (min) => Math.min(min, target ?? min) * 0.995,
    (max) => Math.max(max, target ?? max) * 1.005,
  ];
}

/** « 1,2 M », « 250 k », « 900 » : l'étiquette d'axe, courte. */
export function compactTick(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })}\u202fM`;
  if (a >= 1e3) return `${Math.round(n / 1e3).toLocaleString("fr-FR")}\u202fk`;
  return `${Math.round(n)}`;
}

/** Formateur de l'axe des montants : vide en mode confidentialité (les
 *  graduations donneraient l'ordre de grandeur du patrimoine masqué). */
export function yAxisTick(hidden: boolean): (n: number) => string {
  return hidden ? () => "" : compactTick;
}

function NWTooltip({
  active,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload,
  currency,
}: {
  active?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload?: any[];
  currency: string;
}) {
  const money = useMoney();
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as NetWorthPoint;
  // Au point de jonction, `value` existe : c'est une valeur réelle, pas projetée.
  const isProjected = point.value === undefined;
  const amount = point.value ?? point.projected;
  if (amount === undefined) return null;
  const interest = isProjected && point.contributed !== undefined ? amount - point.contributed : null;
  const range = isProjected && point.low !== undefined && point.high !== undefined && point.high - point.low >= 1;
  return (
    <div className="nwchart-tooltip">
      <span className="nwchart-tooltip-label">{point.label}{isProjected ? " · projeté" : ""}</span>
      <span className="nwchart-tooltip-value">{money(amount, currency)}</span>
      {range && (
        <span className="nwchart-tooltip-label">
          entre {money(point.low!, currency)} et {money(point.high!, currency)}
        </span>
      )}
      {interest !== null && interest > 0 && (
        <span className="nwchart-tooltip-label">dont {money(interest, currency)} d'intérêts</span>
      )}
    </div>
  );
}


const EASE_CSS = `cubic-bezier(${EASE.join(",")})`;

interface CurveFrame { box: DOMRect; pastKey: string; projection: Element | null }

const pastKeyOf = (data: NetWorthPoint[]) => {
  let lastPast = -1;
  data.forEach((p, i) => { if (p.value !== undefined) lastPast = i; });
  return `${data[0]?.t}-${lastPast}-${data[lastPast]?.t}`;
};

/** Changement d'horizon : le passé ne change pas, seules les échelles bougent.
 *  Les deux axes étant linéaires, l'ancienne courbe est une transformée affine
 *  de la nouvelle — on part donc de cette matrice (calculée sur la boîte du
 *  tracé avant/après) et on revient à l'identité : un FLIP exact, en transform
 *  seul, sans repasser par l'interpolation point à point de Recharts. Le
 *  pointillé se trace ensuite depuis aujourd'hui, une fois la courbe posée.
 *
 *  Recharts 3 peint ses tracés APRÈS le commit React (store interne) : un
 *  useLayoutEffect mesurerait l'ancienne courbe. On écoute donc le SVG lui-même ;
 *  un MutationObserver rappelle en microtâche, avant la peinture de l'image. */
function useHorizonTransition(ref: RefObject<HTMLDivElement | null>, data: NetWorthPoint[]) {
  const pastKey = useRef("");
  pastKey.current = pastKeyOf(data);
  // Sans données, le graphe ne rend rien (pas de nœud) : on s'y accroche quand il apparaît.
  const mounted = data.length > 0;
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let prev: CurveFrame | null = null;
    let flight: { from: DOMMatrix; anim: Animation } | null = null;
    const timing = { duration: ROUTE_MS, easing: EASE_CSS };

    const onChange = () => {
      const curve = root.querySelector<SVGPathElement>(".recharts-area-curve");
      if (!curve) { prev = null; return; }
      const frame: CurveFrame = {
        box: curve.getBBox(),
        pastKey: pastKey.current,
        projection: root.querySelector(".nwchart-projection"),
      };
      const before = prev;
      prev = frame;
      if (!before || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      let settled = 0;
      // Recharts recale X puis Y en deux passes : la seconde part de ce qui est
      // À L'ÉCRAN (matrice en cours d'animation), pas de l'ancienne mise en page.
      // Position affichée = départ de l'animation en vol, avancée de sa progression
      // (déjà passée par l'easing). getComputedStyle ne la rend pas fiablement
      // sur du SVG, et vaut l'identité tant que l'animation est « pending ».
      const live = new DOMMatrix();
      if (flight && flight.anim.playState !== "finished") {
        const k = 1 - (flight.anim.effect?.getComputedTiming().progress ?? 0);
        live.a = 1 + (flight.from.a - 1) * k;
        live.d = 1 + (flight.from.d - 1) * k;
        live.e = flight.from.e * k;
        live.f = flight.from.f * k;
      }
      const b = before.box;
      const o = { x: live.a * b.x + live.e, y: live.d * b.y + live.f, width: live.a * b.width, height: live.d * b.height };
      const n = frame.box;
      const moved = Math.abs(o.width - n.width) > 0.5 || Math.abs(o.height - n.height) > 0.5 || Math.abs(o.y - n.y) > 0.5;
      if (before.pastKey === frame.pastKey && moved && n.width > 0) {
        const sx = o.width / n.width;
        const sy = n.height > 0 ? o.height / n.height : 1;
        const tx = o.x - n.x * sx;
        const ty = o.y - n.y * sy;
        const from = new DOMMatrix([sx, 0, 0, sy, tx, ty]);
        for (const el of root.querySelectorAll<SVGElement>(".recharts-area-area, .recharts-area-curve")) {
          const anim = el.animate([{ transform: from.toString() }, { transform: "none" }], timing);
          if (el.classList.contains("recharts-area-curve")) flight = { from, anim };
        }
        // Le point du jour suit la courbe en translation seule : étiré, il deviendrait une ellipse.
        const dot = root.querySelector<SVGCircleElement>(".nwchart-lastdot circle");
        if (dot) {
          const cx = Number(dot.getAttribute("cx")), cy = Number(dot.getAttribute("cy"));
          dot.parentElement?.animate(
            [{ transform: `translate(${cx * sx + tx - cx}px,${cy * sy + ty - cy}px)` }, { transform: "none" }], timing);
        }
        settled = ROUTE_MS * 0.8; // EASE a quasi atterri : le tracé enchaîne sans temps mort
      }
      if (frame.projection && frame.projection !== before.projection) {
        const later = { ...timing, delay: settled, fill: "backwards" as const };
        // Pointillé, ligne du versé et bande des intérêts se tracent ensemble.
        for (const el of root.querySelectorAll(".nwchart-projection, .nwchart-projection-extra")) {
          el.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], later);
        }
        root.querySelector(".nwchart-junction")?.animate([{ opacity: 0 }, { opacity: 1 }], later);
      }
    };

    onChange();
    const mo = new MutationObserver(onChange);
    mo.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["d"] });
    return () => mo.disconnect();
  }, [ref, mounted]);
}

export function NetWorthAreaChart({ data, currency, height = 160, background = false, axisY = false, target }: Props) {
  const gradientId = `nwchart-gradient-${useId().replace(/:/g, "")}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const { hidden } = usePrivacy();
  useHorizonTransition(rootRef, data);
  // Au-delà de 18 mois affichés, le jour n'aide plus : « nov. 2027 ».
  const spanDays = data.length > 1 ? (data[data.length - 1].t - data[0].t) / 86_400_000 : 0;
  const fmtTick = (t: number) =>
    new Date(t).toLocaleDateString("fr-FR", spanDays > 540 ? { month: "short", year: "numeric" } : { day: "numeric", month: "short" });
  if (data.length === 0) {
    return background ? null : <div className="nwchart-empty">Pas encore d'historique</div>;
  }

  // Dernier point PASSÉ (celui qu'on marque) et jonction vers la projection.
  let lastPastIndex = -1;
  data.forEach((p, i) => { if (p.value !== undefined) lastPastIndex = i; });
  const hasProjection = data.some((p) => p.projected !== undefined && p.value === undefined);
  const junctionT = lastPastIndex >= 0 ? data[lastPastIndex].t : undefined;
  const hasInterest = hasProjection && data.some((p) => p.contributed !== undefined && p.value === undefined);
  // Fourchette (rendement ± 2 points) : une bande pâle autour du pointillé.
  const hasRange = hasProjection && data.some((p) => p.value === undefined && p.low !== undefined && p.high !== undefined && p.high - p.low >= 1);
  // Nouvelle projection (horizon ou intérêts composés) = nouvelle ligne, retracée.
  const projectionKey = hasProjection ? `proj-${data[data.length - 1].t}-${Math.round(data[data.length - 1].projected ?? 0)}` : undefined;

  return (
    <div ref={rootRef} className={background ? "nwchart nwchart-bg" : "nwchart"}>
      <ResponsiveContainer width="100%" height={background ? "100%" : height}>
        {/* Marge droite de 10 : le halo du point final fait 7px de rayon et se
            faisait rogner par le bord du cadre. */}
        <ComposedChart data={data} margin={{ top: axisY ? 18 : 8, right: axisY ? 0 : 10, left: 4, bottom: 4 }}>
          <defs>
            {/* Trois arrêts et non deux : le remplissage doit s'éteindre AVANT
                le bas du cadre pour que la courbe se fonde dans le fond au lieu
                d'y poser un bloc coloré. */}
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--violet)" stopOpacity={0.26} />
              <stop offset="55%" stopColor="var(--violet)" stopOpacity={0.09} />
              <stop offset="100%" stopColor="var(--violet)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {/* Fitted Y domain (hidden axis): a net worth varying ±3 % must use
              the full vertical space, not look flat against [0, max]. */}
          <YAxis
            hide={!axisY}
            orientation="right"
            domain={fittedDomain(target?.value)}
            tickFormatter={yAxisTick(hidden)}
            // Étiquettes posées AU-DESSUS de leur repère : centrée sur la ligne du bas,
            // « 145 k » chevauchait la dernière date de l'axe X (« nov. 2031 »).
            tick={hidden ? false : { fill: "var(--text-tertiary)", fontSize: "var(--fs-s)", fontFamily: "var(--font-num)", dy: -7 }}
            tickLine={false}
            axisLine={false}
            width={52}
            tickCount={4}
          />
          {/* Repères horizontaux très pâles : sans eux, la courbe est un lavis
              décoratif sur lequel on ne peut lire aucune valeur. Pas de repères
              verticaux — ils hachent la lecture d'une série temporelle. */}
          <CartesianGrid horizontal vertical={false} stroke="var(--grid-line)" strokeWidth={1} />
          {/* Axe temporel numérique, masqué en mode fond : l'échelle reste
              temporelle (les mois projetés ne sont pas équidistants des jours
              passés) sans rien afficher. */}
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            hide={background}
            tickFormatter={fmtTick}
            tick={{ fill: "var(--text-tertiary)", fontSize: "var(--fs-s)", fontFamily: "var(--font-num)" }}
            tickLine={false}
            axisLine={false}
            minTickGap={48}
          />
          {hasProjection && junctionT !== undefined && (
            <ReferenceLine
              className="nwchart-junction"
              x={junctionT}
              stroke="var(--text-tertiary)"
              strokeOpacity={0.5}
              strokeDasharray="2 3"
            />
          )}
          {target && (
            <ReferenceLine
              className="nwchart-target"
              y={target.value}
              stroke="var(--violet)"
              strokeWidth={1.4}
              strokeDasharray="1.5 3"
              label={hidden ? undefined : {
                value: compactTick(target.value), position: "insideTopRight",
                fill: "var(--violet)", fontSize: "var(--fs-s)", fontFamily: "var(--font-num)", fontWeight: "var(--fw-strong)",
              }}
            />
          )}
          {target?.at !== undefined && (
            <ReferenceDot
              className="nwchart-target-dot"
              x={target.at}
              y={target.value}
              r={4.5}
              fill="var(--bg-card)"
              stroke="var(--violet)"
              strokeWidth={2}
              ifOverflow="discard"
              label={target.label ? {
                value: target.label, position: "top", offset: 10,
                fill: "var(--violet)", fontSize: "var(--fs-s)", fontFamily: "var(--font-num)", fontWeight: "var(--fw-strong)",
              } : undefined}
            />
          )}
          <Tooltip
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            content={(props: any) => <NWTooltip {...props} currency={currency} />}
          />
          {/* Pas d'interpolation Recharts : elle apparie les points par index, or
              changer de période ou d'horizon change leur nombre ET l'échelle de
              temps — la courbe se tordait pendant 1,5 s pendant que le pointillé
              et l'axe sautaient d'un coup. La courbe se recale en une image ; seul
              le futur se trace (voir .nwchart-projection). */}
          <Area
            isAnimationActive={false}
            type="monotone"
            dataKey="value"
            stroke="var(--violet)"
            strokeWidth={2.25}
            fill={`url(#${gradientId})`}
            /* Le dernier point est marqué, et lui seul : c'est là qu'on regarde.
               `dot` est une fonction pour ne rendre QUE ce point — une série de
               3 650 jours avec un disque par point serait illisible. */
            dot={(props) => {
              const { cx, cy, index } = props as { cx: number; cy: number; index: number };
              if (index !== lastPastIndex) return <g key={`d-${index}`} />;
              return (
                <g key="last-point" className="nwchart-lastdot">
                  <circle cx={cx} cy={cy} r={7} fill="var(--violet)" opacity={0.18} />
                  <circle cx={cx} cy={cy} r={4} fill="var(--violet)" stroke="var(--bg-card)" strokeWidth={2} />
                </g>
              );
            }}
            activeDot={{ r: 3.5, fill: "var(--text-bright)", stroke: "var(--violet)", strokeWidth: 1.5 }}
          />
          {hasRange && (
            <Area
              key={`range-${projectionKey}`}
              className="nwchart-projection-extra nwchart-range"
              isAnimationActive={false}
              type="monotone"
              dataKey={(p: NetWorthPoint) => (p.low !== undefined && p.high !== undefined ? [p.low, p.high] : null)}
              stroke="none"
              fill="var(--violet-tint)"
              fillOpacity={1}
              activeDot={false}
            />
          )}
          {/* Intérêts composés : la bande entre le versé (sans intérêt) et le
              total projeté EST la part des intérêts — c'est elle qui rend la
              courbure lisible, invisible sur un seul trait à 5 %/an. */}
          {hasInterest && (
            <Area
              key={`band-${projectionKey}`}
              className="nwchart-projection-extra"
              isAnimationActive={false}
              type="monotone"
              dataKey={(p: NetWorthPoint) =>
                p.contributed !== undefined && p.projected !== undefined ? [p.contributed, p.projected] : null}
              stroke="none"
              fill="var(--band-gain)"
              fillOpacity={1}
              activeDot={false}
            />
          )}
          {hasInterest && (
            <Line
              key={`versé-${projectionKey}`}
              className="nwchart-projection-extra"
              isAnimationActive={false}
              type="monotone"
              dataKey="contributed"
              stroke="var(--text-tertiary)"
              strokeWidth={1.25}
              strokeDasharray="2 3"
              dot={false}
              activeDot={false}
            />
          )}
          {hasProjection && (
            <Line
              key={projectionKey}
              className="nwchart-projection"
              type="monotone"
              dataKey="projected"
              stroke="var(--violet)"
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={false}
              activeDot={{ r: 3.5, fill: "var(--text-bright)", stroke: "var(--violet)", strokeWidth: 1.5 }}
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
