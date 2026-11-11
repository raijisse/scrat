import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Household, TaxSaving, Profile, SimResult, CeilingStatus } from "../types";
import { useMoney } from "../utils/money";
import "./FoyerPanel.css";
import { Icon } from "./icons/Icon";
import { fmtNumber, fmtPct } from "../utils/format";

interface Props {
  household: Household;
  saving: TaxSaving;
  profiles: Profile[];
  currency: string;
  ceiling?: CeilingStatus;
  onEdit?: () => void;
}

export function FoyerPanel({ household, saving, profiles, currency, ceiling, onEdit }: Props) {
  const money = useMoney();
  const isCouple = household.declarants.length >= 2;
  const storeKey = `scrat.foyer.integrated.${household.id}`;
  const [integrated, setIntegrated] = useState(() => localStorage.getItem(storeKey) !== "false");
  const [extra, setExtra] = useState(0);
  const [sim, setSim] = useState<SimResult | null>(null);

  const nameOf = (pid: string) => profiles.find((p) => p.id === pid)?.name ?? pid;
  const toggle = () => {
    const v = !integrated;
    setIntegrated(v);
    localStorage.setItem(storeKey, String(v));
  };

  if (!saving.complete) {
    return (
      <section className="foyer-panel foyer-incomplete">
        <header className="foyer-head">
          <span className="foyer-title">{household.label} — économie d'impôt</span>
          {onEdit && <button className="edit-btn" aria-label="Éditer le foyer" onClick={onEdit}><Icon name="edit" /></button>}
        </header>
        <p className="foyer-hint">À compléter : renseigne le revenu et les parts du foyer.</p>
      </section>
    );
  }

  return (
    <section className="foyer-panel">
      <header className="foyer-head">
        <span className="foyer-title">{household.label} · {fmtNumber(household.parts)} parts</span>
        {isCouple && (
          <button className="foyer-toggle" onClick={toggle}>
            {integrated ? "Vue intégrée" : "Vue cloisonnée"}
          </button>
        )}
        {onEdit && <button className="edit-btn" aria-label="Éditer le foyer" onClick={onEdit}><Icon name="edit" /></button>}
      </header>
      {saving.total_deductible === 0 ? (
        <p className="foyer-zero">
          Aucun versement déductible enregistré cette année — coche « déductible » en saisissant tes versements PER.
        </p>
      ) : (
        <>
          <div className="foyer-saving">− {money(saving.total_saving, currency)}</div>
          <div className="foyer-sub">
            via {money(saving.total_deductible, currency)} versés en déductible · TMI {fmtPct(saving.marginal_rate, { ratio: true, decimals: 0 })}
          </div>
        </>
      )}
      {isCouple && integrated && (
        <ul className="foyer-breakdown">
          {saving.per_declarant.map((d) => (
            <li key={d.profile_id}>{nameOf(d.profile_id)} · {money(d.deductible, currency)} → {d.saving >= 0.5 ? "− " : ""}{money(d.saving, currency)}</li>
          ))}
        </ul>
      )}
      {ceiling && (ceiling.mutualized
        ? ceiling.pool_remaining != null && (
            <div className="foyer-ceiling">Plafond restant (foyer) : {money(ceiling.pool_remaining, currency)}</div>
          )
        : <>
            {ceiling.per_declarant.filter((d) => d.remaining != null).map((d) => (
              <div className="foyer-ceiling" key={d.profile_id}>
                Plafond restant · {nameOf(d.profile_id)} : {money(d.remaining as number, currency)}
                {d.estimated && <span className="foyer-ceiling-est"> (estimation)</span>}
              </div>
            ))}
            {ceiling.per_declarant.filter((d) => d.mode === "exact" && d.ceiling == null).map((d) => (
              <div className="foyer-ceiling foyer-ceiling-todo" key={`todo-${d.profile_id}`}>
                Plafond {nameOf(d.profile_id)} : à compléter
              </div>
            ))}
          </>
      )}
      <div className="foyer-sim">
        <label>Si je verse en plus : <span className="foyer-sim-amount">{money(extra, currency)}</span></label>
        <input
          type="range"
          min={0}
          max={10000}
          step={500}
          value={extra}
          onChange={async (e) => {
            const v = parseInt(e.target.value, 10);
            setExtra(v);
            const s = await invoke<SimResult>("simulate_per_contribution", { householdId: household.id, extra: v });
            setSim(s);
          }}
        />
        {sim != null && extra > 0 && (
          <span className="foyer-sim-result">
            → + {money(sim.saving, currency)} d'économie · tranche {fmtPct(sim.marginal_rate, { ratio: true, decimals: 0 })}
            {sim.deductible_capped && <span className="foyer-sim-cap"> · au-delà de ton plafond, plus d'économie</span>}
          </span>
        )}
      </div>
    </section>
  );
}
