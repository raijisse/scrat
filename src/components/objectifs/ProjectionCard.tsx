import { useMemo, useState } from "react";
import type { DailyPoint } from "../../types";
import { buildChartPoints, downsample, withProjection } from "../../utils/chartSeries";
import { fmtPct } from "../../utils/format";
import { impliedReturn, projectLinear, trendHistory } from "../../utils/projections";
import type { RichText as RichParts } from "../../utils/richText";
import { NetWorthAreaChart } from "../NetWorthAreaChart";
import type { ContributionSource } from "../../utils/plans";
import { Card, CardHeader, EmptyState, InfoTip, Pct, RichText, Segmented } from "../ui";
import { Hypotheses, type RateSetting } from "./Hypotheses";
import type { PaceRuleItem } from "./PaceRules";
import { apportsOf, householdCurve, type ProjectionMember, type TrendData } from "./projectionModel";
import "./ProjectionCard.css";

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
/** Projets retirés de la courbe : un choix d'affichage, gardé sur l'appareil. */
const PROJECTS_KEY = "scrat.objectifs.projets";

function readHorizon(): Horizon {
  try {
    const v = localStorage.getItem(KEY);
    return HORIZONS.some((h) => h.value === v) ? (v as Horizon) : "60";
  } catch {
    return "60";
  }
}

function readProjects(): boolean {
  try {
    return localStorage.getItem(PROJECTS_KEY) !== "0";
  } catch {
    return true;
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
  /** Effet des projets à venir, mois par mois (utils/projects.ts), et leur nombre. */
  projects?: { delta: number[]; count: number };
}

/** Ce que l'effet marché exclut, derrière l'icône. */
const IMPLIED_INFO = "Gains et pertes de marché rapportés au patrimoine financier moyen, hors versements, comptes ajoutés et immobilier.";

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthYear = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;

function sourceOf(members: ProjectionMember[]): ContributionSource {
  const s = new Set(members.map((m) => m.source));
  return s.size === 1 ? [...s][0] : "mixed";
}

/**
 * Projection du patrimoine : pour chaque personne, la tendance des 12 derniers
 * mois (sans les marches des comptes ajoutés, calc01) ou, avec un rendement
 * supposé, les versements capitalisés à ce taux (les livrets au leur, plafond
 * compris), en fourchette ± 2 points. Le foyer est la somme de chacun (P2).
 * Les hypothèses (P4) se règlent ici, repliées sous la courbe.
 */
export function ProjectionCard({ data, members, isFoyer = false, currency, onRate, paceItems = [], onPaceChange = () => {}, projects }: Props) {
  const [horizon, setHorizonState] = useState<Horizon>(readHorizon);
  const [real, setRealState] = useState(readReal);
  const [withProjects, setWithProjectsState] = useState(readProjects);
  const setWithProjects = (v: boolean) => {
    setWithProjectsState(v);
    try {
      localStorage.setItem(PROJECTS_KEY, v ? "1" : "0");
    } catch {
      /* stockage indisponible */
    }
  };
  const adjust = projects && projects.count > 0 && withProjects ? projects.delta : undefined;
  const [apports, setApports] = useState<Record<string, number | undefined>>({});
  const [now] = useState(() => new Date());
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
  const trend = useMemo(() => trendHistory(data), [data]);
  const available = useMemo(() => projectLinear(trend, 12) !== null, [trend]);

  const start: DailyPoint | undefined = data.history[data.history.length - 1];
  const curve = useMemo(
    () => (start ? householdCurve(members, months, now, { start, apports, real, adjust }) : null),
    [members, months, now, start, apports, real, adjust],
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
        ? [
            `≈ `, { money: end.total }, ` en ${monthYear(end.date)} au rythme des 12 derniers mois (`,
            { money: curve.monthly, signed: true }, `/mois, comptes ajoutés exclus).`,
          ]
        : [`≈ `, { money: end.total }, ` en ${monthYear(end.date)} à `, { money: curve.monthly, signed: true }, `/mois.`];

  const rated = members.filter((m) => m.rate !== null);
  const info = rated.length === 0
    ? "Tendance des 12 derniers mois, prolongée."
    : `Placements au rendement supposé, fourchette ± 2 points${members.some((m) => m.livrets.length) ? ", livrets à leur taux" : ""}${isFoyer ? " ; le foyer est la somme de chacun" : ""}.`;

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
  const sharedRate = rated.length > 0 && rated.every((m) => m.rate === rated[0].rate) && rated.length === members.length ? rated[0].rate : null;

  return (
    <Card className="proj-card">
      <CardHeader
        title="Projection du patrimoine"
        info={info}
        action={
          <Segmented
            label="Horizon de projection"
            options={HORIZONS.map((h) => ({ ...h, disabled: !available }))}
            value={horizon}
            onChange={setHorizon}
          />
        }
      />
      {!available ? (
        <EmptyState
          compact
          icon="trend"
          title="Projection dès 3 mois de relevés."
        />
      ) : (
        <>
          <NetWorthAreaChart data={series} currency={currency} height={260} axisY />
          <ul className="proj-legend" aria-hidden="true">
            <li><i className="proj-sw proj-sw--past" />Patrimoine</li>
            <li><i className="proj-sw proj-sw--proj" />Projection</li>
            {ranged && <li><i className="proj-sw proj-sw--band" />Fourchette</li>}
          </ul>
          {headline && (
            <p className="proj-headline">
              <RichText parts={headline} currency={currency} />
            </p>
          )}
          <Hypotheses
            members={hypMembers}
            isFoyer={isFoyer}
            real={real}
            onReal={setReal}
            onRate={onRate}
            onApports={(id, v) => setApports((a) => ({ ...a, [id]: v }))}
            paceItems={paceItems}
            onPaceChange={onPaceChange}
            currency={currency}
            projects={projects && projects.count > 0 ? { count: projects.count, on: withProjects, onToggle: setWithProjects } : undefined}
          />
        </>
      )}
      <p className="u-note proj-implied">
        {implied === null ? (
          "Effet marché sur 12 mois : pas encore 12 mois d'historique."
        ) : (
          <>
            Effet marché sur 12 mois :{" "}
            <span className={`num ${implied < 0 ? "money-neg" : "money-pos"}`}>{fmtPct(implied, { ratio: true, signed: true })}</span>
            {sharedRate !== null && <> · hypothèse <Pct value={sharedRate} ratio />/an</>}
            {" "}
            <InfoTip label="Effet marché sur 12 mois" text={IMPLIED_INFO} />
          </>
        )}
      </p>
    </Card>
  );
}
