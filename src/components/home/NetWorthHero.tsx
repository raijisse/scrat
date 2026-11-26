import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { PerfStat as PerfStatData } from "../../types";
import type { GrowthPeriod, SplitParts } from "../../utils/growth";
import { BenchmarkLine, Card, DeltaChip, Glyph, GrowthSplit, Money, PerfStat, Segmented, type SegmentedOption } from "../ui";
import { fiscalitePath } from "../shell/routes";
import { fmtDate } from "../../utils/format";
import { HOME_PERIODS } from "./homeModel";
import "./NetWorthHero.css";

/**
 * Le héros de l'accueil : le patrimoine net et son net de sortie à gauche ; à
 * droite la variation de la période — neutre, et toujours décomposée en
 * épargne · prêt remboursé · comptes ajoutés · valorisation (règle n° 1) ;
 * dessous, en pleine largeur, la courbe en couches. À l'ordinateur, le
 * rendement des placements (règle n° 3) vit dans le détail de la valorisation ;
 * au téléphone, en tête de la carte de la courbe.
 */
interface Props {
  total: number;
  currency: string;
  isFoyer: boolean;
  period: GrowthPeriod;
  onPeriodChange: (p: GrowthPeriod) => void;
  /** Les trois parts de la variation ; null sans historique. */
  parts: SplitParts | null;
  /** « depuis le 1er janvier 2026 », « 2026 · suivi depuis le 30 mai 2026 » */
  sinceText: string;
  perf: PerfStatData | null | undefined;
  /** Faux sans compte de placement : pas de rendement à montrer. */
  showPerf: boolean;
  /** Contexte d'un gain sans taux (foyer) : « en 2026 ». */
  perfPeriodLabel: string;
  asOf: string;
  /** null : rien à montrer ; « unknown » : un versé inconnu, net de sortie « — ». */
  netExit: { value: number; tax: number } | "unknown" | null;
  /** La courbe, ou son état vide. */
  chart: ReactNode;
  /** Téléphone : héros sur le fond, courbe dans sa propre carte. */
  phone?: boolean;
  /** Téléphone : toucher la barre ouvre la cascade. */
  onSplitOpen?: () => void;
  /** Date pointée sur la courbe (lecture au doigt) : le chiffre et la barre
   *  sont ceux de ce jour-là ; le net de sortie, qui n'existe qu'aujourd'hui,
   *  s'efface. */
  pointedAt?: string | null;
}

/** Téléphone : vrai quand le grand chiffre est passé sous la barre du haut. */
function useScrolledPast(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [past, setPast] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;
    // 64 px : la barre du haut (56 px) et un peu d'air.
    const io = new IntersectionObserver(([e]) => setPast(!e.isIntersecting && e.boundingClientRect.top < 64), {
      rootMargin: "-64px 0px 0px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [enabled]);
  return [ref, past] as const;
}

export function NetWorthHero(p: Props) {
  const [numRef, collapsed] = useScrolledPast(!!p.phone);
  const year = p.asOf.slice(0, 4);
  const options: SegmentedOption<GrowthPeriod>[] = HOME_PERIODS.map((v) => ({ value: v, label: v === "YTD" ? year : v }));
  const segmented = (
    <Segmented options={options} value={p.period} onChange={p.onPeriodChange} label="Période" block={p.phone} className="nwh-seg" />
  );
  const scope = p.isFoyer ? "Patrimoine du foyer" : "Patrimoine";
  const eyebrow = p.pointedAt ? `${scope} · ${fmtDate(p.pointedAt, "court")}` : scope;
  const hasSplit = p.parts !== null && (p.parts.delta !== 0 || p.parts.epargne !== 0 || p.parts.pret !== 0 || p.parts.ajoutes !== 0 || p.parts.valorisation !== 0);

  const netLink = p.pointedAt ? null : p.netExit === "unknown" ? (
    <Link to={fiscalitePath("sortie")} className="nwh-net">
      Net de sortie <span className="u-faint">—</span>
      <span className="nwh-net-end">
        <Glyph name="right" size={14} />
      </span>
    </Link>
  ) : p.netExit && (
    <Link to={fiscalitePath("sortie")} className="nwh-net">
      Net de sortie <Money value={p.netExit.value} currency={p.currency} />
      <span aria-hidden="true"> · </span>
      après <Money value={p.netExit.tax} currency={p.currency} />{" "}
      <span className="nwh-net-end">
        d'impôt
        <Glyph name="right" size={14} />
      </span>
    </Link>
  );

  const splitBar = hasSplit && p.parts && (
    p.onSplitOpen ? (
        <div
          className="nwh-split nwh-split--tap"
          role="button"
          tabIndex={0}
          aria-label="Voir d'où vient la variation"
          onClick={p.onSplitOpen}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              p.onSplitOpen?.();
            }
          }}
        >
          <GrowthSplit parts={p.parts} currency={p.currency} />
        </div>
      ) : (
        <GrowthSplit parts={p.parts} currency={p.currency} className="nwh-split" />
      )
  );
  const split = hasSplit && p.parts && (
    <>
      <div className="nwh-delta">
        <DeltaChip value={p.parts.delta} currency={p.currency} />
        <span>{p.sinceText}</span>
      </div>
      {splitBar}
    </>
  );

  const head = (
    <div className="nwh-main">
      <div className="label-micro">{eyebrow}</div>
      <div ref={numRef}>
        <Money value={p.total} currency={p.currency} size="hero" className="nwh-num" roll />
      </div>
      {split}
    </div>
  );

  if (p.phone) {
    return (
      <>
        {/* Le grand titre replié : une barre compacte collée sous celle du haut
            quand le chiffre est sorti de l'écran. Décorative : le chiffre reste
            dans la page pour les lecteurs d'écran. */}
        <div className="nwh-mini-dock" aria-hidden="true">
          <div className={collapsed ? "nwh-mini is-shown" : "nwh-mini"}>
            <span className="nwh-mini-k">{scope}</span>
            <Money value={p.total} currency={p.currency} className="nwh-mini-v" roll />
          </div>
        </div>
        <section className="nwh-phone" data-tour="dashboard-perf" aria-label={scope}>
          {head}
          {netLink}
        </section>
        <Card className="nwh-chart-card" aria-label="Courbe du patrimoine">
          {p.showPerf && (
            <div className="nwh-chart-head">
              <span className="label-micro">Rendement placements</span>
              <PerfStat stat={p.perf} layout="inline" asOf={p.asOf} periodLabel={p.perfPeriodLabel} currency={p.currency} />
              <BenchmarkLine stat={p.perf} className="nwh-bench" />
            </div>
          )}
          {p.chart}
          {segmented}
        </Card>
      </>
    );
  }

  return (
    <Card variant="hero" className="nwh" data-tour="dashboard-perf" aria-label={scope}>
      <div className="nwh-top">
        <div className="nwh-main">
          <div className="label-micro">{eyebrow}</div>
          <Money value={p.total} currency={p.currency} size="hero" className="nwh-num" roll />
          {netLink}
        </div>
        <div className="nwh-side">
          <div className="nwh-delta-head">
            {hasSplit && p.parts && (
              <div className="nwh-delta-big">
                <Money value={p.parts.delta} currency={p.currency} size="lg" signed className="nwh-delta-num" roll />
                <span className="nwh-since">{p.sinceText}</span>
              </div>
            )}
            {segmented}
          </div>
          {splitBar}
        </div>
      </div>
      <div className="nwh-chart">{p.chart}</div>
    </Card>
  );
}
