import { Avatar, AvatarStack, Chip, Gauge, Glyph, Money, Pct, PerfStat, RichText } from "../ui";
import { useAppData } from "../../AppDataContext";
import { useScope } from "../../ScopeContext";
import type { CeilingView, PerfView } from "../../utils/accountRows";
import { fmtPct } from "../../utils/format";
import { fmtSince } from "../../utils/perfDisplay";
import { frenchDay } from "../../utils/growth";
import type { FiscalBadge } from "./fiscal";

/**
 * Cellules partagées du tableau Patrimoine, de sa version mobile et de la
 * fiche : titulaire, rendement, plafond / échéance.
 */

/** Nom et variante d'avatar d'un profil : plein pour le premier du foyer. */
export function useOwners() {
  const { profiles } = useAppData();
  const { members } = useScope();
  const order = members.length > 0 ? members : profiles;
  return (profileId: string) => {
    const name = profiles.find((p) => p.id === profileId)?.name ?? profileId;
    const i = order.findIndex((p) => p.id === profileId);
    return { name, variant: (i <= 0 ? "solid" : "soft") as "solid" | "soft" };
  };
}

export function OwnerAvatar({ profileId, size = 28 }: { profileId: string; size?: 22 | 28 | 40 }) {
  const owner = useOwners()(profileId);
  return <Avatar name={owner.name} variant={owner.variant} size={size} />;
}

export function OwnersAvatar({ profileIds, size = 28 }: { profileIds: string[]; size?: 22 | 28 }) {
  const owners = useOwners();
  if (profileIds.length === 1) return <OwnerAvatar profileId={profileIds[0]} size={size} />;
  return <AvatarStack names={profileIds.map((id) => owners(id).name)} size={size} />;
}

/** Raison affichée à la place d'un rendement absent. */
export function perfEmptyLabel(perf: Extract<PerfView, { kind: "none" }>): string {
  if (perf.reason === "regulated") return "taux réglementé";
  if (perf.reason === "stale") return perf.since ? `non réévalué depuis le ${fmtSince(perf.since)}` : "non réévalué";
  return "non calculé";
}

/** Rendement d'une ligne (cellule à droite) ou d'une fiche. */
export function PerfCell({ perf, currency, layout = "cell" }: { perf: PerfView; currency?: string; layout?: "cell" | "hero" }) {
  if (perf.kind === "stat") return <PerfStat stat={perf.stat} layout={layout} currency={currency} />;
  if (perf.kind === "pru") {
    const tone = Math.round(perf.pct * 10) > 0 ? "pos" : Math.round(perf.pct * 10) < 0 ? "neg" : "neutral";
    return (
      <div className={`ui-perf ui-perf--${layout} ${layout === "cell" ? "ui-perf--end" : "ui-perf--start"}`}>
        <span className="ui-perf-main">
          <span className={`num ui-perf-pct ui-perf-pct--${tone}`}>{fmtPct(perf.pct, { signed: true })}</span>
        </span>
        <span className="ui-perf-sub">
          depuis l'achat · <Money value={perf.gain} currency={currency} signed />
        </span>
      </div>
    );
  }
  if (perf.kind === "rate") {
    // Un taux n'est pas une perf : neutre, jamais vert.
    const since = `depuis le ${frenchDay(perf.from)}`;
    return (
      <div className={`ui-perf ui-perf--${layout} ${layout === "cell" ? "ui-perf--end" : "ui-perf--start"}`} title={`Taux en vigueur ${since}`}>
        <span className="ui-perf-main">
          <span className="num ui-perf-pct">{fmtPct(perf.rate, { ratio: true })}/an</span>
        </span>
        {layout === "hero" && <span className="ui-perf-sub">{since}</span>}
      </div>
    );
  }
  return <PerfStat stat={null} layout={layout} emptyLabel={perfEmptyLabel(perf)} />;
}

/** Texte court du rendement pour la liste mobile (« +39,0 % » « cumulé ») :
 *  la mention dit de quelle mesure il s'agit (§0.3), le détail est sur la fiche. */
export function perfShort(perf: PerfView): { text: string; hint: string; tone: "pos" | "neg" | "" } {
  if (perf.kind === "rate") return { text: `${fmtPct(perf.rate, { ratio: true })}/an`, hint: "", tone: "" };
  const pct = perf.kind === "stat" ? perf.stat.return_cumulative ?? null : perf.kind === "pru" ? perf.pct : null;
  if (pct == null) return { text: "", hint: "", tone: "" };
  const r = Math.round(pct * 10);
  return { text: fmtPct(pct, { signed: true }), hint: perf.kind === "pru" ? "depuis l'achat" : "cumulé", tone: r > 0 ? "pos" : r < 0 ? "neg" : "" };
}

/** Plafond : jauge violette, ambre seulement une fois atteint (spec §0.2).
 *  `withAmount` : le plafond en € à côté de la pastille, sauf s'il est écrit
 *  juste au-dessus (carte fiscale de la fiche). L'en-tête de colonne dit déjà
 *  « Plafond » : « 90 % · reste … » suffit. « Versements » reste : le plafond
 *  du PEA porte sur les versements, pas sur le solde. */
export function CeilingGauge({ ceiling, label, size = 6, currency, withAmount = true }: { ceiling: CeilingView; label: string; size?: 4 | 6 | 8; currency?: string; withAmount?: boolean }) {
  if (ceiling.full) {
    return (
      <div className="pat-ceiling">
        <Gauge value={100} tone="full" size={size} label={label} />
        <span className="pat-ceiling-full">
          <Chip variant="warn" size="sm">Plafond atteint</Chip>
          {withAmount && <Money value={ceiling.ceiling} currency={currency} />}
        </span>
      </div>
    );
  }
  const start = ceiling.basis === "deposits"
    ? <>Versements <Money value={ceiling.used} currency={currency} /> / <Money value={ceiling.ceiling} currency={currency} /></>
    : <><Pct value={ceiling.pct} decimals={0} /> · reste <Money value={ceiling.remaining} currency={currency} /></>;
  return (
    <div className="pat-ceiling">
      <Gauge value={ceiling.pct} size={size} label={label} />
      <span>{start}</span>
    </div>
  );
}

export function FiscalBadgeView({ badge, currency }: { badge: FiscalBadge; currency?: string }) {
  return (
    <span className={badge.tone === "warn" ? "pat-badge pat-badge--warn" : "pat-badge"}>
      <Glyph name={badge.icon} size={15} />
      <span>
        <RichText parts={badge.text} currency={currency} />
      </span>
    </span>
  );
}
