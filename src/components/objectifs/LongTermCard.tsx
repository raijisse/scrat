import { useMemo, useState, type ReactNode } from "react";
import type { DailyPoint } from "../../types";
import { buildChartPoints, downsample, withProjection } from "../../utils/chartSeries";
import { monthLabel } from "../../utils/objectives";
import { impliedReturn, projectLinear, trendHistory } from "../../utils/projections";
import type { RichText as RichParts } from "../../utils/richText";
import { useIsPhone } from "../../platform";
import { NetWorthAreaChart } from "../NetWorthAreaChart";
import type { ContributionSource } from "../../utils/plans";
import { Card, EmptyState, InfoTip, RichText, Segmented } from "../ui";
import { Hypotheses, type RateSetting } from "./Hypotheses";
import type { PaceRuleItem } from "./PaceRules";
import { apportsOf, householdCurve, type ProjectionMember, type TrendData } from "./projectionModel";
import "./LongTermCard.css";

type Horizon = "12" | "24" | "36" | "60" | "120";
const HORIZONS: { value: Horizon; label: string }[] = [
  { value: "12", label: "+1a" },
  { value: "24", label: "+2a" },
  { value: "36", label: "+3a" },
  { value: "60", label: "+5a" },
  { value: "120", label: "+10a" },
];
const KEY = "scrat.objectifs.horizon";
/** Euros d'aujourd'hui : un choix d'affichage, gardé sur l'appareil. */
const REAL_KEY = "scrat.objectifs.reel";

function readHorizon(): Horizon {
  try {
    const v = localStorage.getItem(KEY);
    return HORIZONS.some((h) => h.value === v) ? (v as Horizon) : "60";
  } catch {
    return "60";
  }
}

function readReal(): boolean {
  try {
    return localStorage.getItem(REAL_KEY) === "1";
  } catch {
    return false;
  }
}

/** Une personne dans la carte : sa projection et son hypothèse stockée. */
export interface ProjectionCardMember extends ProjectionMember {
  setting: RateSetting;
  writable: boolean;
}

interface Props {
  /** Données du périmètre affiché (profil, ou foyer fusionné) : la courbe passée et l'effet marché. */
  data: TrendData;
  /** Une personne en profil, chacun en foyer (la projection est leur somme). */
  members: ProjectionCardMember[];
  isFoyer?: boolean;
  currency: string;
  /** Rendement d'une personne changé : `commit` à la fin du geste (à enregistrer). */
  onRate: (id: string, setting: RateSetting, commit: boolean) => void;
  /** Mois repérés du rythme (P3) et leur règle. */
  paceItems?: PaceRuleItem[];
  onPaceChange?: () => void;
  /** L'en-tête de la carte (titre ; l'objectif en tête, le cas échéant). */
  head?: ReactNode;
  /** Ancre de la carte dans la page. */
  id?: string;
  /** La phrase de l'objectif, en tête de la feuille des hypothèses (téléphone). */
  preview?: ReactNode;
  /** La cible tracée sur la courbe, et le mois où la projection l'atteint (null : hors d'atteinte). */
  target?: { value: number; months: number | null } | null;
  /** Apports supposés de chacun (« et si… ») : la courbe ET la phrase les suivent. */
  apports: Record<string, number | undefined>;
  onApports: (id: string, monthly: number | undefined) => void;
  now: Date;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthYear = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const timeOf = (iso: string) => new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)).getTime();

function sourceOf(members: ProjectionMember[]): ContributionSource {
  const s = new Set(members.map((m) => m.source));
  return s.size === 1 ? [...s][0] : "mixed";
}

/**
 * Le long terme en un bloc (30/11) : l'objectif en tête, posé sur la courbe
 * (ligne de cible, mois où la projection l'atteint), puis les hypothèses —
 * une feuille au téléphone, une colonne à l'ordinateur. Courbe et phrase
 * sortent du même moteur (memberCurve = goalStreams) : pour chaque personne,
 * versements et gains moyens par compte sur 12 mois, hors mois exceptionnels,
 * ou ses versements au rendement supposé. Le foyer est la somme de chacun.
 */
export function LongTermCard({
  data, members, isFoyer = false, currency, onRate, paceItems = [], onPaceChange = () => {}, head, id, preview, target, apports, onApports, now,
}: Props) {
  const phone = useIsPhone();
  const [horizon, setHorizonState] = useState<Horizon>(readHorizon);
  const [real, setRealState] = useState(readReal);
  const setHorizon = (h: Horizon) => {
    setHorizonState(h);
    try {
      localStorage.setItem(KEY, h);
    } catch {
      /* stockage indisponible */
    }
  };
  const setReal = (v: boolean) => {
    setRealState(v);
    try {
      localStorage.setItem(REAL_KEY, v ? "1" : "0");
    } catch {
      /* stockage indisponible */
    }
  };
  const months = Number(horizon);
  // Trois mois de relevés au moins : en deçà, les moyennes ne disent rien.
  const available = useMemo(() => projectLinear(trendHistory(data), 12) !== null, [data]);

  const start: DailyPoint | undefined = data.history[data.history.length - 1];
  const curve = useMemo(
    () => (start ? householdCurve(members, months, now, { start, apports, real }) : null),
    [members, months, now, start, apports, real],
  );

  const implied = useMemo(() => impliedReturn(data), [data]);

  const series = useMemo(() => {
    // Le passé récent seulement : sur +10 ans, deux ans d'historique suffisent à lire la pente.
    const last = data.history[data.history.length - 1]?.date;
    const from = last ? `${+last.slice(0, 4) - 2}${last.slice(4)}` : "";
    const past = downsample(buildChartPoints(data.history.filter((p) => p.date >= from)), 400);
    return withProjection(past, curve?.points ?? null);
  }, [data.history, curve]);

  const source = sourceOf(members);
  const end = curve?.points[curve.points.length - 1];
  const ranged = !!end && end.high - end.low >= 1;
  const headline: RichParts | null = !end || !curve
    ? null
    : ranged
      ? [`Entre `, { money: end.low, compact: true }, ` et `, { money: end.high, compact: true }, ` en ${monthYear(end.date)}`]
      : curve.noneRated && source === "pace"
        ? [`≈ `, { money: end.total }, ` en ${monthYear(end.date)} au rythme des 12 derniers mois (`, { money: curve.monthly, signed: true }, `/mois).`]
        : [`≈ `, { money: end.total }, ` en ${monthYear(end.date)} à `, { money: curve.monthly, signed: true }, `/mois.`];

  const rated = members.filter((m) => m.rate !== null);
  const info = rated.length === 0
    ? "Versements et gains moyens de chaque compte sur 12 mois, hors mois exceptionnels, plus le capital remboursé des prêts."
    : `Placements au rendement supposé, fourchette ± 2 points${members.some((m) => m.livrets.length) ? ", livrets à leur taux" : ""}${isFoyer ? " ; le foyer est la somme de chacun" : ""}.`;

  // La cible sur la courbe ; le point daté seulement dans l'horizon, en euros courants.
  const k = target?.months;
  const at = curve && k != null && k > 0 && k <= months && !real ? curve.points[k]?.date : undefined;
  const chartTarget = target ? { value: target.value, ...(at ? { at: timeOf(at), label: monthLabel(now, k!) } : {}) } : undefined;

  const hypMembers = members.map((m) => ({
    id: m.id,
    name: m.name,
    setting: m.setting,
    apports: apports[m.id] ?? apportsOf(m),
    computed: apportsOf(m),
    source: m.source,
    hasLivrets: m.livrets.length > 0,
    writable: m.writable,
  }));
  const headlineEl = headline && (
    <p className="proj-headline">
      <RichText parts={headline} currency={currency} /> <InfoTip label="Projection" text={info} />
    </p>
  );
  const hypotheses = (layout: "sheet" | "column") => (
    <Hypotheses
      members={hypMembers}
      isFoyer={isFoyer}
      real={real}
      onReal={setReal}
      onRate={onRate}
      onApports={onApports}
      paceItems={paceItems}
      onPaceChange={onPaceChange}
      currency={currency}
      layout={layout}
      implied={implied}
      preview={layout === "sheet" ? <>{preview}{headlineEl}</> : undefined}
    />
  );

  return (
    <Card className="lt-card" id={id}>
      {head}
      <div className="lt-body">
        <div className="lt-chart">
          <Segmented
            label="Horizon de projection"
            options={HORIZONS.map((h) => ({ ...h, disabled: !available }))}
            value={horizon}
            onChange={setHorizon}
          />
          {!available ? (
            <EmptyState compact icon="trend" title="Projection dès 3 mois de relevés." />
          ) : (
            <>
              <NetWorthAreaChart data={series} currency={currency} height={260} axisY target={chartTarget} />
              <ul className="proj-legend" aria-hidden="true">
                <li><i className="proj-sw proj-sw--past" />Patrimoine</li>
                <li><i className="proj-sw proj-sw--proj" />Projection</li>
                {ranged && <li><i className="proj-sw proj-sw--band" />Fourchette</li>}
                {target && <li><i className="proj-sw proj-sw--target" />Objectif</li>}
              </ul>
              {headlineEl}
              {phone && hypotheses("sheet")}
            </>
          )}
        </div>
        {available && !phone && hypotheses("column")}
      </div>
    </Card>
  );
}
