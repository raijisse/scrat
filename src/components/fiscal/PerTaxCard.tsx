import { useEffect, useId, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { SimResult } from "../../types";
import { fmtPct } from "../../utils/format";
import { parseAmount } from "../../utils/parseAmount";
import { AmountInput, Avatar, Button, Callout, Card, CardHeader, EmptyState, Gauge, InfoTip, Money } from "../ui";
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
export function PerSimulator({ per, currency }: { per: PerModel; currency: string }) {
  const id = useId();
  const [raw, setRaw] = useState("1 000");
  const [result, setResult] = useState<{ amount: number; sim: SimResult | null } | null>(null);
  const amount = parseAmount(raw);
  const valid = Number.isFinite(amount) && amount > 0;

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    const t = setTimeout(() => {
      invoke<SimResult>("simulate_per_contribution", { householdId: per.household.id, extra: amount })
        .then((sim) => !cancelled && setResult({ amount, sim: sim ?? null }))
        .catch(() => !cancelled && setResult({ amount, sim: null }));
    }, SIM_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [amount, valid, per.household.id]);

  const sim = result?.amount === amount ? result.sim : null;
  const fallback = per.tmi != null ? Math.min(amount, per.remaining ?? amount) * per.tmi : null;
  const saving = sim ? sim.saving : fallback;

  return (
    <div className="fisc-sim">
      <div>
        <label className="fisc-sim-title" htmlFor={id}>
          Simuler un versement
        </label>
        <div className="fisc-sim-sub">
          avant le 31 déc.{per.tmi != null && ` · TMI ${fmtPct(per.tmi, { ratio: true, decimals: 0 })}`}
        </div>
      </div>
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

/** Le détail du plafond, derrière l'icône de la note. */
function noteInfo(state: PerModel["ceilingState"], mutualized: boolean): string | null {
  const parts = [
    state === "estimated" && "10\u00a0% des revenus, au moins 4\u00a0710\u00a0€ (10\u00a0% du PASS). Le montant exact figure sur l'avis d'impôt.",
    state === "known" && "Reports des trois années précédentes inclus.",
    mutualized && "Mutualisés : chacun peut verser sur la part inutilisée de l'autre.",
  ].filter((s): s is string => !!s);
  return parts.length ? parts.join(" ") : null;
}

/** PER et impôt sur le revenu : économie de l'année, plafond, simulateur. */
export function PerTaxCard({ per, year, currency, onEditHousehold, className }: Props) {
  if (!per) {
    return (
      <Card stretch className={className}>
        <CardHeader title="PER et impôt sur le revenu" sub="Ce que tes versements font économiser." />
        <EmptyState
          compact
          icon="users"
          title="Configure ton foyer fiscal"
          body="Pour estimer l'impôt économisé par tes versements PER."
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
  return (
    <Card stretch className={className}>
      <CardHeader title="PER et impôt sur le revenu" sub={`Versements déductibles du revenu imposable ${year}.`} />
      {!per.complete ? (
        <Callout tone="warn" icon="alert">
          Renseigne le revenu imposable du foyer pour estimer l'impôt économisé.{" "}
          {onEditHousehold && (
            <button type="button" className="ui-link fisc-inline-link" onClick={onEditHousehold}>
              Compléter le foyer
            </button>
          )}
        </Callout>
      ) : (
        <div className="fisc-per-big">
          <Money value={per.taxSaved} currency={currency} size="lg" />
          <span className="u-muted">d'impôt en moins pour {year}</span>
        </div>
      )}

      {per.pool != null && per.remaining != null ? (
        <Gauge
          className="fisc-per-gauge"
          size={10}
          value={per.pool > 0 ? (Math.max(0, per.pool - per.remaining) / per.pool) * 100 : 0}
          label="Plafond PER utilisé"
          start={
            <>
              <Money value={per.deductible} currency={currency} /> versés sur <Money value={per.pool} currency={currency} /> de
              plafond{several ? " foyer" : ""}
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
            <Money value={per.deductible} currency={currency} /> versés en {year} · plafond non renseigné
          </span>
          {onEditHousehold && (
            <button type="button" className="ui-link fisc-inline-link" onClick={onEditHousehold}>
              Le renseigner
            </button>
          )}
        </div>
      )}

      {several && (
        <ul className="fisc-per-people">
          {per.declarants.map((d, i) => (
            <li key={d.id}>
              <Avatar name={d.name} size={22} variant={i === 0 ? "solid" : "soft"} />
              <span className="fisc-per-who">
                {d.name} ·{" "}
                {d.ceiling != null ? (
                  <>
                    plafond <Money value={d.ceiling} currency={currency} />
                  </>
                ) : (
                  "plafond non renseigné"
                )}
              </span>
              <span className="fisc-per-used">
                <Money value={d.used} currency={currency} /> {d.used >= 2 ? "versés" : "versé"}
              </span>
            </li>
          ))}
        </ul>
      )}

      {per.complete && <PerSimulator per={per} currency={currency} />}

      <p className="u-note fisc-per-note">
        {per.ceilingState === "estimated"
          ? "Plafond estimé"
          : per.ceilingState === "known"
            ? "Plafonds de l'avis d'impôt"
            : "Plafond : avis d'impôt, « Plafond épargne retraite »"}
        {per.mutualized && several && " · mutualisés"}
        {noteInfo(per.ceilingState, per.mutualized && several) && (
          <>
            {"\u00a0"}
            <InfoTip label="Plafond PER" text={noteInfo(per.ceilingState, per.mutualized && several)!} />
          </>
        )}
      </p>
    </Card>
  );
}
