import { useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Household, TaxSaving, Profile, SimResult } from "../types";
import { useMoney } from "../utils/money";
import "./FoyerPanel.css";

interface Props {
  household: Household;
  saving: TaxSaving;
  profiles: Profile[];
  currency: string;
}

export function FoyerPanel({ household, saving, profiles, currency }: Props) {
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
        <span className="foyer-title">{household.label} — économie d'impôt</span>
        <p className="foyer-hint">À compléter : renseigne le revenu et les parts du foyer.</p>
      </section>
    );
  }

  return (
    <section className="foyer-panel">
      <header className="foyer-head">
        <span className="foyer-title">{household.label} · {household.parts} parts</span>
        {isCouple && (
          <button className="foyer-toggle" onClick={toggle}>
            {integrated ? "Vue intégrée" : "Vue cloisonnée"}
          </button>
        )}
      </header>
      <div className="foyer-saving">− {money(saving.total_saving, currency)}</div>
      <div className="foyer-sub">
        via {money(saving.total_deductible, currency)} versés en déductible · TMI {(saving.marginal_rate * 100).toFixed(0)}%
      </div>
      {isCouple && integrated && (
        <ul className="foyer-breakdown">
          {saving.per_declarant.map((d) => (
            <li key={d.profile_id}>{nameOf(d.profile_id)} · {money(d.deductible, currency)} → − {money(d.saving, currency)}</li>
          ))}
        </ul>
      )}
      <div className="foyer-sim">
        <label>Si je verse en plus : {money(extra, currency)}</label>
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
            → + {money(sim.saving, currency)} d'économie · tranche {(sim.marginal_rate * 100).toFixed(0)}%
          </span>
        )}
      </div>
    </section>
  );
}
