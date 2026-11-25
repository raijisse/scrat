import { useEffect, useId, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { SimResult } from "../../types";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { AmountInput, Avatar, Button, Card, CardHeader, EmptyState, Gauge, InfoTip, Money, Pct, Segmented } from "../ui";
import type { PerModel } from "./fiscalModel";

interface Props {
  per: PerModel | null;
  year: string;
  currency: string;
  /** Ouvre la feuille du foyer ; absent hors ligne. */
  onEditHousehold?: () => void;
  className?: string;
}

const SIM_DELAY_MS = 300;

/**
 * Simulateur : « si je verse X avant le 31 décembre, combien d'impôt en
 * moins ? ». Le serveur calcule (simulate_per_contribution, plafond restant
 * compris) ; s'il ne répond pas, repli sur montant × TMI, signalé « ≈ ».
 */
export function PerSimulator({ per, year = todayLocalIso().slice(0, 4), currency }: { per: PerModel; year?: string; currency: string }) {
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
      <div>
        <label className="fisc-sim-title" htmlFor={id}>
          Simuler un versement
        </label>
        <div className="fisc-sim-sub">avant le 31 déc. {year}</div>
      </div>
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
 *  trouver est dit sur la tuile du haut, seul rappel de la page.) */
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

/** PER et impôt sur le revenu : économie de l'année, plafond, simulateur. */
export function PerTaxCard({ per, year, currency, onEditHousehold, className }: Props) {
  if (!per) {
    return (
      <Card stretch className={className}>
        <CardHeader title="PER et impôt sur le revenu" />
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
  return (
    <Card stretch className={className}>
      <CardHeader title="PER et impôt sur le revenu" />
      {/* Revenus manquants : la tuile du haut le dit déjà ; ici, le lien seul. */}
      <div className="fisc-per-big">
        {per.complete ? <Money value={per.taxSaved} currency={currency} size="lg" /> : <span className="num fisc-dash">—</span>}
        <span className="u-muted">d'impôt en moins</span>
        {!per.complete && onEditHousehold && (
          <button type="button" className="ui-link fisc-inline-link" onClick={onEditHousehold}>
            Compléter le foyer
          </button>
        )}
      </div>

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
          <span>
            <Money value={per.deductible} currency={currency} /> versés en {year}
          </span>
        </div>
      )}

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

      {/* 70 ans et plus pour tous : plus rien à simuler. */}
      {per.complete && !per.allClosed && <PerSimulator per={per} year={year} currency={currency} />}

      {label && (
        <p className="u-note fisc-per-note">
          {label}
          {info && (
            <>
              {"\u00a0"}
              <InfoTip label="Plafond PER" text={info} />
            </>
          )}
        </p>
      )}
    </Card>
  );
}
