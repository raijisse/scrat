import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { fmtPct } from "../../utils/format";
import { parseAmount } from "../../utils/parseAmount";
import { CONTRIBUTION_LABEL, type ContributionSource } from "../../utils/plans";
import { AmountInput, Chip, Glyph, IconButton, InfoTip, Money, Sheet, withPct } from "../ui";
import { PaceRules, type PaceRuleItem } from "./PaceRules";
import "./Hypotheses.css";

/** Hypothèse de rendement d'un profil, telle que stockée (set_projection_interest). */
export interface RateSetting {
  on: boolean;
  rate: number;
}

export interface MemberHypothesis {
  id: string;
  name: string;
  setting: RateSetting;
  /** Versements mensuels de la projection : supposés (« et si… ») ou les siens. */
  apports: number;
  /** Les siens : programmés ou rythme moyen. */
  computed: number;
  source: ContributionSource;
  hasLivrets: boolean;
  /** Écriture possible chez ce profil (pas hors ligne, pas un lien de partage). */
  writable: boolean;
}

interface Props {
  members: MemberHypothesis[];
  isFoyer: boolean;
  real: boolean;
  onReal: (real: boolean) => void;
  /** `commit` : fin du geste, à enregistrer. */
  onRate: (id: string, setting: RateSetting, commit: boolean) => void;
  /** undefined : revenir à ses versements. */
  onApports: (id: string, monthly: number | undefined) => void;
  paceItems: PaceRuleItem[];
  onPaceChange: () => void;
  currency: string;
  /** sheet : une ligne qui ouvre une feuille (téléphone) ; column : toujours ouvertes (ordinateur). */
  layout?: "sheet" | "column";
  /** Effet marché des 12 derniers mois (null : moins de 12 mois d'historique ; absent : pas de ligne). */
  implied?: number | null;
  /** En tête de la feuille : la phrase de l'objectif, qui suit le curseur. */
  preview?: ReactNode;
}

/** Ce que l'effet marché exclut, derrière l'icône. */
const IMPLIED_INFO = "Gains et pertes de marché rapportés au patrimoine financier moyen, hors versements, comptes ajoutés et immobilier.";

const rateLabel = (s: RateSetting) => (s.on && s.rate > 0 ? `${fmtPct(s.rate, { ratio: true })}/an` : "rythme actuel");

/** La ligne repliée : « 4,0 %/an · 1 113 €/mois · euros courants ». */
export function Summary({ members, real, currency }: {
  members: Pick<MemberHypothesis, "id" | "name" | "setting" | "apports">[];
  /** Absent : pas de mention des euros (page d'un projet). */
  real?: boolean;
  currency?: string;
}) {
  if (members.length === 0) return null;
  const labels = members.map((m) => rateLabel(m.setting));
  const same = labels.every((l) => l === labels[0]);
  const rateParts: ReactNode[] = same
    ? [withRate(labels[0], members[0].setting)]
    : members.map((m) => <span key={m.id}>{m.name} {withRate(rateLabel(m.setting), m.setting)}</span>);
  const apports = members.reduce((t, m) => t + m.apports, 0);
  const parts: ReactNode[] = [
    ...rateParts,
    <span key="apports"><Money value={apports} currency={currency} />/mois</span>,
    ...(real === undefined ? [] : [real ? "euros d'aujourd'hui" : "euros courants"]),
  ];
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {p}
        </span>
      ))}
    </>
  );
}

function withRate(label: string, s: RateSetting): ReactNode {
  const text = label.charAt(0).toUpperCase() + label.slice(1);
  return s.on && s.rate > 0 ? withPct(text, s.rate, { ratio: true }) : text;
}

function RateControl({ m, isFoyer, onRate }: { m: MemberHypothesis; isFoyer: boolean; onRate: Props["onRate"] }) {
  const { on, rate } = m.setting;
  const of = isFoyer ? ` de ${m.name}` : "";
  // Le dernier taux du geste : on l'enregistre au lâcher, quel que soit le rendu entre-temps.
  const dragged = useRef(rate);
  dragged.current = rate;
  const commit = () => onRate(m.id, { on: true, rate: dragged.current }, true);
  return (
    <div className="hyp-row hyp-rate">
      <span className="hyp-switch-line">
        <label className="hyp-switch">
          <input
            type="checkbox"
            role="switch"
            aria-label={`Rendement supposé${of}`}
            checked={on}
            disabled={!m.writable}
            onChange={(e) => onRate(m.id, { on: e.target.checked, rate }, true)}
          />
          <span className="hyp-switch-track" aria-hidden="true" />
          Rendement supposé
        </label>
        <InfoTip
          label="Rendement supposé"
          text={
            on
              ? m.hasLivrets
                ? "Placements au taux choisi, livrets à leur taux, hors immobilier. Fourchette : ± 2 points."
                : "Versements capitalisés au taux choisi, hors immobilier. Fourchette : ± 2 points."
              : "Sans : rythme des 12 derniers mois, sans hypothèse de rendement."
          }
        />
      </span>
      {on && (
        <span className="hyp-slider">
          <input
            type="range"
            aria-label={`Rendement annuel supposé des placements${of}`}
            min={0}
            max={8}
            step={0.5}
            value={rate * 100}
            disabled={!m.writable}
            onChange={(e) => {
              dragged.current = Number(e.target.value) / 100;
              onRate(m.id, { on: true, rate: dragged.current }, false);
            }}
            onPointerUp={commit}
            onKeyUp={commit}
          />
          <span className="hyp-slider-val num">{fmtPct(rate, { ratio: true })}/an</span>
        </span>
      )}
    </div>
  );
}

function ApportsField({ m, isFoyer, currency, onApports }: { m: MemberHypothesis; isFoyer: boolean; currency: string; onApports: Props["onApports"] }) {
  const changed = Math.abs(m.apports - m.computed) >= 0.5;
  const [raw, setRaw] = useState(() => String(Math.round(m.apports)));
  // Revenu à ses versements (ou changé ailleurs) : le champ suit.
  useEffect(() => {
    setRaw((r) => {
      const typed = parseAmount(r);
      return Number.isFinite(typed) && Math.abs(typed - m.apports) < 0.5 ? r : String(Math.round(m.apports));
    });
  }, [m.apports]);
  return (
    <div className="hyp-row hyp-apports">
      <label className="hyp-label" htmlFor={`hyp-apports-${m.id}`}>
        Apports
      </label>
      <span className="hyp-amount">
        <AmountInput
          id={`hyp-apports-${m.id}`}
          className="ui-input hyp-input"
          aria-label={`Apports mensuels supposés${isFoyer ? ` de ${m.name}` : ""}`}
          value={raw}
          onChange={(text, parsed) => {
            setRaw(text);
            if (Number.isFinite(parsed)) onApports(m.id, parsed);
          }}
        />
        <span className="hyp-unit">€/mois</span>
      </span>
      {changed ? (
        <IconButton
          icon="refresh"
          variant="ghost"
          label={`Revenir aux versements${isFoyer ? ` de ${m.name}` : ""}`}
          onClick={() => {
            onApports(m.id, undefined);
            setRaw(String(Math.round(m.computed)));
          }}
        />
      ) : (
        <Chip size="sm" variant={m.source === "pace" ? "neutral" : "violet"} className="hyp-source">
          {CONTRIBUTION_LABEL[m.source]}
        </Chip>
      )}
      {changed && (
        <span className="hyp-was u-note">
          au lieu de <Money value={m.computed} currency={currency} />
        </span>
      )}
    </div>
  );
}

/**
 * Les hypothèses de la projection (lot D, P4), repliées derrière une ligne
 * « 4,0 %/an · 1 113 €/mois · euros courants » : rendement (le même que
 * l'objectif long terme), apports supposés, euros d'aujourd'hui, et la règle
 * des versements hors rythme (P3). En foyer, chacun garde son hypothèse.
 */
export function Hypotheses({
  members, isFoyer, real, onReal, onRate, onApports, paceItems, onPaceChange, currency, layout = "sheet", implied, preview,
}: Props) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  if (members.length === 0) return null;
  const panel = (
    <div className="hyp-panel">
      {members.map((m) => (
        <section key={m.id} className="hyp-member" aria-label={isFoyer ? `Hypothèses de ${m.name}` : "Hypothèses"}>
          {isFoyer && <span className="hyp-name">{m.name}</span>}
          <RateControl m={m} isFoyer={isFoyer} onRate={onRate} />
          <ApportsField m={m} isFoyer={isFoyer} currency={currency} onApports={onApports} />
        </section>
      ))}
      {implied !== undefined && (
        <div className="hyp-row hyp-implied">
          {implied === null ? (
            <span className="u-note">Effet marché sur 12 mois : pas encore 12 mois d'historique.</span>
          ) : (
            <span className="u-note">
              Effet marché sur 12 mois :{" "}
              <span className={`num ${implied < 0 ? "money-neg" : "money-pos"}`}>{fmtPct(implied, { ratio: true, signed: true })}</span>{" "}
              <InfoTip label="Effet marché sur 12 mois" text={IMPLIED_INFO} />
            </span>
          )}
        </div>
      )}
      <div className="hyp-row">
        <label className="hyp-switch">
          <input type="checkbox" role="switch" checked={real} onChange={(e) => onReal(e.target.checked)} />
          <span className="hyp-switch-track" aria-hidden="true" />
          Euros d'aujourd'hui
        </label>
        <InfoTip label="Euros d'aujourd'hui" text="Inflation supposée : 2 %/an, la cible de la BCE." />
      </div>
      <PaceRules
        items={paceItems}
        currency={currency}
        disabled={!members.some((m) => m.writable)}
        onChange={onPaceChange}
      />
    </div>
  );
  if (layout === "column") {
    return (
      <section className="hyp hyp--column" aria-labelledby={titleId}>
        <h3 id={titleId} className="label-micro hyp-title">
          Hypothèses
        </h3>
        {panel}
      </section>
    );
  }
  return (
    <div className="hyp">
      <button type="button" className="hyp-toggle" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Glyph name="percent" size={16} />
        <span className="hyp-sum">
          <span className="sr-only">Hypothèses : </span>
          <Summary members={members} real={real} currency={currency} />
        </span>
        <Glyph name="right" size={16} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Hypothèses">
        {preview && <div className="hyp-preview">{preview}</div>}
        {panel}
      </Sheet>
    </div>
  );
}
