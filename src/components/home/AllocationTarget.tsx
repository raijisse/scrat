import { useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useWriteProfile } from "../../ScopeContext";
import type { AllocationSlice, AllocationTarget as Target, AssetClass, Rebalance } from "../../types";
import { CLASS_LABELS } from "../../utils";
import { parseAmount } from "../../utils/parseAmount";
import { Button, IconButton, InfoTip, Money, Pct } from "../ui";
import "./AllocationTarget.css";

/** Classes qui peuvent avoir une part visée : tout sauf l'immobilier. */
const TARGETABLE = (Object.keys(CLASS_LABELS) as AssetClass[]).filter((c) => c !== "real_estate");

const INFO =
  "Sur le patrimoine financier classé, hors immobilier et « à classer ». Impôt d'une vente au moins chère : rien dans un PEA, une assurance-vie, un PER, un PEE (arbitrage, hors retrait) ou sur un livret ; 31,4 % des plus-values dans un CTO ou sur la crypto.";
const INFO_FOYER = `${INFO} Foyer : la somme des cibles de chacun ; sans cible, la répartition actuelle.`;

/** Parts entières qui somment à 100 (le reste d'arrondi va à la plus grosse). */
function wholeShares(values: { cls: AssetClass; pct: number }[]): Record<string, string> {
  const rounded = values.map((v) => ({ ...v, pct: Math.round(v.pct) }));
  const sum = rounded.reduce((t, v) => t + v.pct, 0);
  if (rounded.length && sum !== 100 && sum > 0) {
    const big = rounded.reduce((a, b) => (b.pct > a.pct ? b : a));
    big.pct += 100 - sum;
  }
  return Object.fromEntries(rounded.map((v) => [v.cls, v.pct ? String(v.pct) : ""]));
}

/** Point de départ du formulaire : la cible, sinon la répartition actuelle (hors immobilier). */
function startingShares(rebalance: Rebalance | null | undefined, slices: AllocationSlice[]): Record<string, string> {
  if (rebalance) return wholeShares(rebalance.rows.filter((r) => r.target_pct > 0).map((r) => ({ cls: r.asset_class, pct: r.target_pct })));
  const fin = slices.filter((x) => x.asset_class !== "real_estate");
  const base = fin.reduce((t, x) => t + x.amount, 0);
  return wholeShares(base > 0 ? fin.map((x) => ({ cls: x.asset_class, pct: (x.amount / base) * 100 })) : []);
}

function Editor({ rebalance, slices, onDone, onCancel }: {
  rebalance: Rebalance | null | undefined;
  slices: AllocationSlice[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => startingShares(rebalance, slices));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = (c: AssetClass) => {
    const v = parseAmount(values[c] ?? "");
    return Number.isFinite(v) ? v : 0;
  };
  const total = TARGETABLE.reduce((t, c) => t + parsed(c), 0);
  const ok = Math.abs(total - 100) <= 0.05 && TARGETABLE.every((c) => parsed(c) >= 0 && parsed(c) <= 100);
  const save = async (targets: Target[]) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("set_allocation_targets", { targets });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="alloc-target-form"
      aria-label="Allocation cible"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) void save(TARGETABLE.filter((c) => parsed(c) > 0).map((c) => ({ asset_class: c, pct: parsed(c) })));
      }}
    >
      <div className="alloc-target-fields">
        {TARGETABLE.map((c) => (
          <label key={c} className="alloc-target-field">
            <span>{CLASS_LABELS[c]}</span>
            <span className="alloc-target-input">
              <input
                className="ui-input num"
                inputMode="decimal"
                aria-label={`Part visée : ${CLASS_LABELS[c]}`}
                value={values[c] ?? ""}
                placeholder="0"
                onChange={(e) => setValues((v) => ({ ...v, [c]: e.target.value }))}
              />
              <span aria-hidden="true">%</span>
            </span>
          </label>
        ))}
      </div>
      <p className={ok ? "alloc-target-total" : "alloc-target-total alloc-target-total--off"} aria-live="polite">
        Total <Pct value={total} decimals={0} />
      </p>
      {error && <p className="alloc-target-error" role="alert">{error}</p>}
      <div className="alloc-target-actions">
        {rebalance && (
          <Button variant="ghost" onClick={() => void save([])} disabled={busy}>
            Effacer la cible
          </Button>
        )}
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Annuler
        </Button>
        <Button variant="primary" type="submit" disabled={busy || !ok}>
          Enregistrer
        </Button>
      </div>
    </form>
  );
}

/**
 * Allocation cible et coût du rééquilibrage (lot D, P5), sous la répartition
 * par classes : « Actions 29 % · cible 50 % · −27 000 € », et l'impôt qu'une
 * vente de l'excédent coûterait. On montre l'écart et son coût, jamais quoi
 * acheter. La cible se règle dans le profil.
 */
export function AllocationTarget({ rebalance, slices, currency, onChanged, isFoyer }: {
  rebalance: Rebalance | null | undefined;
  /** Répartition actuelle : point de départ d'une première cible. */
  slices: AllocationSlice[];
  currency: string;
  onChanged: () => void;
  isFoyer?: boolean;
}) {
  const write = useWriteProfile();
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <section className="alloc-target">
        <Editor rebalance={rebalance} slices={slices} onDone={() => { setEditing(false); onChanged(); }} onCancel={() => setEditing(false)} />
      </section>
    );
  }
  if (!rebalance) {
    return write.canWrite ? (
      <p className="alloc-target-define">
        <button type="button" className="ui-link" onClick={() => setEditing(true)}>
          Définir une cible
        </button>
      </p>
    ) : null;
  }
  // Une classe sans cible et sous 0,5 % (les espèces d'un PEA) ne dit rien de l'équilibre.
  const rows = rebalance.rows.filter((r) => r.target_pct >= 0.5 || r.pct >= 0.5);
  return (
    <section className="alloc-target" aria-label="Allocation cible">
      <div className="alloc-target-head">
        <span className="alloc-target-title">Cible</span>
        <InfoTip label="Allocation cible" text={isFoyer ? INFO_FOYER : INFO} />
        {write.canWrite && (
          <IconButton icon="pencil" variant="ghost" label="Modifier la cible" onClick={() => setEditing(true)} className="alloc-target-edit" />
        )}
      </div>
      <ul className="alloc-target-rows">
        {rows.map((r) => (
          <li key={r.asset_class} className="alloc-target-row">
            <span className="alloc-target-label">{CLASS_LABELS[r.asset_class]}</span>
            <span className="alloc-target-pcts">
              <Pct value={r.pct} decimals={0} /> · cible <Pct value={r.target_pct} decimals={0} />
            </span>
            <Money value={Math.round(r.gap / 100) * 100} signed currency={currency} className="alloc-target-gap" />
          </li>
        ))}
      </ul>
      <p className="alloc-target-foot">
        Impôt d'un rééquilibrage : <Money value={rebalance.sale_tax} currency={currency} />
      </p>
    </section>
  );
}
