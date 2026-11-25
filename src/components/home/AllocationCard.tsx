import { useState } from "react";
import { Link } from "react-router-dom";
import { invoke } from "../../invoke-adapter";
import { splitScopedId, useWriteProfile } from "../../ScopeContext";
import type { AllocationSlice, AssetClass, Rebalance, UnclassifiedItem } from "../../types";
import { CLASS_LABELS } from "../../utils";
import { fmtPct } from "../../utils/format";
import { useMoney } from "../../utils/money";
import { Card, CardHeader, Money, Segmented, StackedBar, type BarKind } from "../ui";
import { patrimoinePath, type PatrimoineGroup } from "../shell/routes";
import { UNCLASSIFIED_KEY, type AllocationRow } from "./homeModel";
import { AllocationTarget } from "./AllocationTarget";
import "./AllocationCard.css";

/**
 * « Répartition » : une barre empilée et la liste, par groupe d'enveloppes
 * ou par classe d'actifs. Séquentielle violette (--seq-*) : la catégorie se
 * lit au libellé, la couleur ne fait que relier la barre à la ligne. Remplace
 * le donut des classes d'actifs. Les avoirs « à classer » se classent ici.
 */
export type AllocationView = "enveloppes" | "classes";

interface Props {
  envelopes: AllocationRow[];
  classes: AllocationRow[];
  unclassified: UnclassifiedItem[];
  /** Écart à l'allocation cible (lot D) ; null sans cible. */
  rebalance?: Rebalance | null;
  /** Répartition du serveur : point de départ d'une première cible. */
  slices?: AllocationSlice[];
  isFoyer?: boolean;
  currency: string;
  /** Recharge après un classement. */
  onChanged: () => void;
  phone?: boolean;
  className?: string;
}

const VIEW_KEY = "scrat.home.allocation";

function readView(): AllocationView {
  try {
    return localStorage.getItem(VIEW_KEY) === "classes" ? "classes" : "enveloppes";
  } catch {
    return "enveloppes";
  }
}

function kindOf(row: AllocationRow, rank: number): BarKind {
  if (row.key === UNCLASSIFIED_KEY) return "added";
  return `seq-${Math.min(rank + 1, 6)}` as BarKind;
}

export function AllocationCard({ envelopes, classes, unclassified, rebalance, slices = [], isFoyer, currency, onChanged, phone, className }: Props) {
  const [view, setViewState] = useState<AllocationView>(readView);
  const setView = (v: AllocationView) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* stockage indisponible : le choix vaut pour la session */
    }
  };
  const shown = view === "classes" && classes.length > 0 ? classes : envelopes;
  const isClasses = shown === classes;
  const toggle = classes.length > 0 && (
    <Segmented<AllocationView>
      variant="ui"
      label="Répartition par"
      value={isClasses ? "classes" : "enveloppes"}
      onChange={setView}
      block={phone}
      options={[
        { value: "enveloppes", label: "Enveloppes" },
        { value: "classes", label: "Classes d'actifs" },
      ]}
    />
  );

  const href = (r: AllocationRow) =>
    isClasses ? patrimoinePath({ par: "classe" }) : patrimoinePath({ groupe: r.key as PatrimoineGroup });
  const summary = shown.map((r) => `${r.label} ${fmtPct(r.pct, { decimals: 0 })}`).join(", ");

  return (
    <Card stretch={!phone} className={className ? `alloc ${className}` : "alloc"}>
      {phone ? toggle && <div className="alloc-toggle">{toggle}</div> : <CardHeader title="Répartition" action={toggle || undefined} />}
      <StackedBar
        height={14}
        label={summary}
        segments={shown.map((r, i) => ({ value: Math.max(0, r.value), kind: kindOf(r, i), label: r.label }))}
        className="alloc-bar"
      />
      <ul className="alloc-rows">
        {shown.map((r, i) => (
          <li key={r.key}>
            <Link to={href(r)} className="alloc-row">
              <i className={`alloc-dot ui-bar-seg--${kindOf(r, i)}`} aria-hidden="true" />
              <span className="alloc-label">{phone ? r.short : r.label}</span>
              <Money value={r.value} currency={currency} className="alloc-num" />
              <span className="alloc-pct num">{fmtPct(r.pct)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {isClasses && <AllocationTarget rebalance={rebalance} slices={slices} currency={currency} onChanged={onChanged} isFoyer={isFoyer} />}
      {isClasses && unclassified.length > 0 && <Unclassified items={unclassified} currency={currency} onChanged={onChanged} />}
    </Card>
  );
}

/** Classer un avoir sans classe : écriture → profil requis (en foyer, « Choisir le profil »). */
function Unclassified({ items, currency, onChanged }: { items: UnclassifiedItem[]; currency: string; onChanged: () => void }) {
  const money = useMoney();
  const write = useWriteProfile();
  const [busy, setBusy] = useState<string | null>(null);
  const total = items.reduce((t, u) => t + u.amount, 0);

  const classify = async (item: UnclassifiedItem, value: AssetClass) => {
    setBusy(item.id);
    try {
      if (item.kind === "account") await invoke("set_account_asset_class", { accountId: item.id, assetClass: value });
      else await invoke("set_position_asset_class", { positionId: item.id, assetClass: value });
      onChanged();
    } catch (err) {
      console.error("[scrat] classify failed", err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <details className="alloc-unclassified">
      <summary>
        {money(total, currency, { text: true })} à classer{write.canWrite ? " — choisis une classe" : ""}
      </summary>
      <ul>
        {items.map((u) => (
          <li key={u.id} className="alloc-unclassified-row">
            <span className="alloc-unclassified-label">{u.label}</span>
            <Money value={u.amount} currency={currency} className="alloc-unclassified-amount" />
            {write.canWrite ? (
              <select
                className="alloc-classify"
                aria-label={`Classer ${u.label}`}
                defaultValue=""
                disabled={busy === u.id}
                onChange={(e) => {
                  if (e.target.value) void classify(u, e.target.value as AssetClass);
                }}
              >
                <option value="" disabled>
                  Classer…
                </option>
                {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
                  <option key={c} value={c}>
                    {CLASS_LABELS[c]}
                  </option>
                ))}
              </select>
            ) : write.reason === "foyer" ? (
              <button type="button" className="ui-link" onClick={() => write.chooseProfile(splitScopedId(u.id)?.profileId)}>
                {write.chooseLabel}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
