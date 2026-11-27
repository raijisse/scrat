import { useEffect, useId, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { SimResult } from "../../types";
import { parseAmount } from "../../utils/parseAmount";
import { fmtPct } from "../../utils/format";
import { AmountInput, Avatar, Button, Card, CardHeader, EmptyState, Gauge, InfoTip, Money, Pct, Segmented } from "../ui";
import { PER_EARLY_RELEASE } from "../patrimoine/fiscal";
import type { PerModel } from "./fiscalModel";

interface Props {
  per: PerModel | null;
  year: string;
  currency: string;
  /** Ouvre la feuille du foyer ; absent hors ligne. */
  onEditHousehold?: () => void;
  /** Un PER ouvert : la note « Bloqué jusqu'à la retraite ». */
  hasPerAccount?: boolean;
  className?: string;
}

const SIM_DELAY_MS = 300;

/**
 * Simulateur : « si je verse X avant le 31 décembre, combien d'impôt en
 * moins ? ». Le serveur calcule (simulate_per_contribution, plafond restant
 * compris) ; s'il ne répond pas, repli sur montant × TMI, signalé « ≈ ».
 */
export function PerSimulator({ per, currency }: { per: PerModel; currency: string }) {
  const id = useId();
  const [raw, setRaw] = useState("1 000");
  const [result, setResult] = useState<{ amount: number; unit: string; sim: SimResult | null } | null>(null);
  // En couple (vue foyer) : chacun son foyer fiscal, le versement est celui d'une personne.
  const payers = per.units.filter((u) => u.complete);
  const [payer, setPayer] = useState(payers[0]?.id ?? per.household.id);
  const unit = payers.find((u) => u.id === payer) ?? per.units[0];
  const unitId = unit?.id ?? per.household.id;
  const amount = parseAmount(raw);
  const valid = Number.isFinite(amount) && amount > 0;

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    const t = setTimeout(() => {
      invoke<SimResult>("simulate_per_contribution", { householdId: unitId, extra: amount })
        .then((sim) => !cancelled && setResult({ amount, unit: unitId, sim: sim ?? null }))
        .catch(() => !cancelled && setResult({ amount, unit: unitId, sim: null }));
    }, SIM_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [amount, valid, unitId]);

  const sim = result?.amount === amount && result.unit === unitId ? result.sim : null;
  const tmi = unit?.tmi ?? per.tmi;
  const fallback = tmi != null ? Math.min(amount, unit?.remaining ?? per.remaining ?? amount) * tmi : null;
  const saving = sim ? sim.saving : fallback;

  return (
    <div className="fisc-sim">
      <label className="fisc-sim-title" htmlFor={id}>
        Simuler un versement
      </label>
      {payers.length > 1 && (
        <Segmented
          variant="ui"
          block
          className="fisc-sim-who"
          label="Versé par"
          options={payers.map((u) => ({ value: u.id, label: u.name }))}
          value={unitId}
          onChange={setPayer}
        />
      )}
      <span className="fisc-sim-in">
        <AmountInput id={id} className="num" value={raw} onChange={(r) => setRaw(r)} aria-describedby={`${id}-out`} />
        <span className="fisc-sim-cur" aria-hidden="true">€</span>
      </span>
      <div className="fisc-sim-out" id={`${id}-out`} aria-live="polite">
        <span className="u-muted">Impôt en moins</span>
        {valid && saving != null ? (
          <span>
            {!sim && <span className="u-faint">≈ </span>}
            <Money value={saving} currency={currency} size="md" />
          </span>
        ) : (
          <span className="num u-faint">—</span>
        )}
      </div>
      {sim?.deductible_capped && (
        <p className="fisc-sim-note">Au-delà du plafond restant, le surplus n'est plus déductible.</p>
      )}
    </div>
  );
}

/** Le détail du plafond, derrière l'icône de la note. (Plafond absent : où le
 *  trouver est dit sur la ligne du plafond, seul rappel de la page.) */
function noteInfo(state: PerModel["ceilingState"], mutualized: boolean): string | null {
  const parts = [
    state === "estimated" && "10\u00a0% des revenus, au moins 4\u00a0710\u00a0€ (10\u00a0% du PASS). Le montant exact figure sur l'avis d'impôt.",
    // LF 2026 art. 10 : 5 ans de report pour les plafonds nés à partir de 2026, 3 avant.
    state === "known" && "Reports des années précédentes inclus.",
    mutualized && "Mutualisés : chacun peut verser sur la part inutilisée de l'autre.",
  ].filter((s): s is string => !!s);
  return parts.length ? parts.join(" ") : null;
}

/** Libellé de la note du plafond ; null quand il n'y a rien à qualifier. */
function noteLabel(state: PerModel["ceilingState"], mutualized: boolean): string | null {
  if (state === "estimated") return mutualized ? "Plafond estimé · mutualisés" : "Plafond estimé";
  if (state === "known") return mutualized ? "Plafonds de l'avis d'impôt · mutualisés" : "Plafonds de l'avis d'impôt";
  return mutualized ? "Plafonds mutualisés" : null;
}

/**
 * PER, la première carte de la page : ce qui se fait avant le 31 décembre.
 * L'impôt évité, le versé de chacun, le plafond (ou de quoi le renseigner),
 * le simulateur, puis les notes : plafonds mutualisés, PER bloqué jusqu'à la
 * retraite. Chacun de ces chiffres n'est dit qu'ici.
 */
export function PerTaxCard({ per, year, currency, onEditHousehold, hasPerAccount, className }: Props) {
  if (!per) {
    return (
      <Card stretch className={className}>
        <CardHeader title="PER" />
        <EmptyState
          compact
          icon="users"
          title="Configure ton foyer fiscal"
          action={
            onEditHousehold && (
              <Button variant="primary" onClick={onEditHousehold}>
                Configurer le foyer
              </Button>
            )
          }
        />
      </Card>
    );
  }

  const several = per.declarants.length > 1;
  // En couple : chacun sa TMI, dite sur sa ligne.
  const tmiOf = (profileId: string) =>
    per.units.length > 1 ? per.units.find((u) => u.profileIds.includes(profileId))?.tmi ?? null : null;
  const mutualized = per.mutualized && several;
  const label = noteLabel(per.ceilingState, mutualized);
  const info = noteInfo(per.ceilingState, mutualized);
  // Le serveur calcule l'impôt avec et sans les versements (barème, plafonnement du quotient familial, décote).
  const savedInfo = `Impôt ${per.units.length > 1 ? "de chacun" : "du foyer"} avec et sans les versements déductibles, ${
    per.tmi != null ? `TMI ${fmtPct(per.tmi, { ratio: true, decimals: 0 })}` : "TMI de chacun"
  }. Hors contribution sur les hauts revenus.`;
  const fill = (text: string) =>
    onEditHousehold && (
      <button type="button" className="ui-link fisc-inline-link" onClick={onEditHousehold}>
        {text}
      </button>
    );
  return (
    <Card stretch className={className}>
      {/* 70 ans et plus pour tous : plus de déduction, plus d'échéance. */}
      <CardHeader title={per.allClosed ? "PER" : `PER · avant le 31 déc. ${year}`} />
      <div className="fisc-per-big">
        {per.complete ? <Money value={per.taxSaved} currency={currency} size="lg" /> : <span className="num fisc-dash">—</span>}
        <span className="u-muted">d'impôt en moins</span>
        {per.complete ? <InfoTip label="Impôt en moins" text={savedInfo} /> : fill("Compléter le foyer")}
      </div>

      {several && (
        <ul className="fisc-per-people">
          {per.declarants.map((d, i) => (
            <li key={d.id}>
              <Avatar name={d.name} size={22} variant={i === 0 ? "solid" : "soft"} />
              <span className="fisc-per-who">
                {d.name}
                {tmiOf(d.id) != null && (
                  <>
                    {" "}· TMI <Pct value={tmiOf(d.id)!} ratio decimals={0} />
                  </>
                )}
                {d.closed ? (
                  " · non déductible"
                ) : d.ceiling != null && (
                  <>
                    {" "}· plafond <Money value={d.ceiling} currency={currency} />
                  </>
                )}
              </span>
              <span className="fisc-per-used">
                <Money value={d.used} currency={currency} /> {d.used >= 2 ? "versés" : "versé"}
              </span>
            </li>
          ))}
        </ul>
      )}

      {per.pool != null && per.remaining != null ? (
        <Gauge
          className="fisc-per-gauge"
          size={10}
          value={per.pool > 0 ? (Math.max(0, per.pool - per.remaining) / per.pool) * 100 : 0}
          label="Plafond PER utilisé"
          start={
            <>
              <Money value={per.deductible} currency={currency} /> versés sur <Money value={per.pool} currency={currency} />
            </>
          }
          end={
            <>
              reste <Money value={per.remaining} currency={currency} />
            </>
          }
        />
      ) : (
        <div className="fisc-per-missing">
          {!several && (
            <span>
              <Money value={per.deductible} currency={currency} /> versés en {year}
            </span>
          )}
          {per.allClosed ? (
            // LF 2026 : plus de déduction à 70 ans.
            <span>70 ans et plus : non déductible</span>
          ) : (
            <span className="fisc-per-room">
              <span>
                Plafond non renseigné{"\u00a0"}
                <InfoTip label="Plafond PER" text="Sur l'avis d'impôt, rubrique « Plafond épargne retraite »." />
              </span>
              {fill("Renseigner")}
            </span>
          )}
        </div>
      )}

      {per.complete && !per.allClosed && <PerSimulator per={per} currency={currency} />}

      {(label || hasPerAccount) && (
        <p className="u-note fisc-per-note">
          {label && (
            <span>
              {label}
              {info && (
                <>
                  {"\u00a0"}
                  <InfoTip label={label} text={info} />
                </>
              )}
            </span>
          )}
          {hasPerAccount && (
            <span>
              Bloqué jusqu'à la retraite{"\u00a0"}
              <InfoTip label="Cas de déblocage" text={PER_EARLY_RELEASE} />
            </span>
          )}
        </p>
      )}
    </Card>
  );
}
