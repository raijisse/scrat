import type { Account, AllocationTarget, AssetClass, DashboardData, EnvelopeType, Rebalance, RebalanceRow } from "../types";
import { versedNet } from "../utils/accountRows";
import { lastCash } from "../utils/cash";
import { isCryptoAccount, PFU_RATE } from "../utils/exitTax";

/**
 * Démo : l'écart à l'allocation cible et le coût d'une vente (lot D, P5),
 * miroir de src-tauri/src/allocation.rs (`rebalance`) sur les données en
 * mémoire. La démo n'a pas de serveur pour le recalculer.
 */

/** allocation.rs `cash_class` : la part cash d'un compte, par enveloppe. */
function cashClass(e: EnvelopeType): AssetClass | null {
  switch (e) {
    case "livret_a": case "ldds": case "lep": case "pel": return "money_market";
    case "assurance_vie": return "funds_euro";
    case "pea": case "pea_pme": case "cto": return "cash";
    default: return null;
  }
}

interface Held {
  cls: AssetClass;
  amount: number;
  /** Part imposée de la valeur ; null : vente sans impôt. */
  taxed: number | null;
}

function saleTax(amount: number, held: Held[]): number {
  let left = amount - held.filter((h) => h.taxed === null).reduce((t, h) => t + h.amount, 0);
  let tax = 0;
  for (const h of held.filter((x) => x.taxed !== null).sort((a, b) => a.taxed! - b.taxed!)) {
    if (left <= 0) break;
    const sold = Math.min(left, h.amount);
    tax += sold * h.taxed! * PFU_RATE;
    left -= sold;
  }
  return tax;
}

export function demoRebalance(d: DashboardData, targets: AllocationTarget[]): Rebalance | null {
  if (targets.length === 0) return null;
  const held: Held[] = [];
  const lineValue = (accountId: string) =>
    (d.portfolios[accountId]?.lines ?? []).reduce((t, l) => t + (l.market_value ?? l.position.shares * l.position.avg_cost), 0);
  for (const a of d.accounts as Account[]) {
    const cash = lastCash(a.id, d.entries, d.accounts);
    const cls = a.asset_class ?? cashClass(a.envelope_type);
    if (!cls || cash <= 0) continue;
    let taxed: number | null = null;
    if (isCryptoAccount(a)) {
      const value = cash + lineValue(a.id);
      taxed = value > 0 ? Math.min(1, Math.max(0, value - versedNet(a, d.entries)) / value) : 0;
    }
    held.push({ cls, amount: cash, taxed });
  }
  for (const pf of Object.values(d.portfolios ?? {})) {
    for (const l of pf.lines) {
      const value = l.market_value ?? l.position.shares * l.position.avg_cost;
      if (value <= 0) continue;
      const a = d.accounts.find((x) => x.id === l.position.account_id);
      const taxable = !!a && (a.envelope_type === "cto" || isCryptoAccount(a));
      const cost = l.position.shares * l.position.avg_cost;
      held.push({ cls: l.position.asset_class ?? "stocks", amount: value, taxed: taxable ? Math.min(1, Math.max(0, value - cost) / value) : null });
    }
  }
  const fin = held.filter((h) => h.cls !== "real_estate");
  const base = fin.reduce((t, h) => t + h.amount, 0);
  const classes: AssetClass[] = targets.map((t) => t.asset_class);
  for (const h of fin) if (!classes.includes(h.cls)) classes.push(h.cls);
  const rows: RebalanceRow[] = classes
    .filter((c) => c !== "real_estate")
    .map((asset_class) => {
      const of = fin.filter((h) => h.cls === asset_class);
      const amount = of.reduce((t, h) => t + h.amount, 0);
      const target_pct = targets.find((t) => t.asset_class === asset_class)?.pct ?? 0;
      const gap = amount - (target_pct / 100) * base;
      return { asset_class, amount, pct: base > 0 ? (amount / base) * 100 : 0, target_pct, gap, sale_tax: gap > 0 ? saleTax(gap, of) : 0 };
    })
    .sort((a, b) => b.target_pct - a.target_pct || b.amount - a.amount);
  return { base, rows, sale_tax: rows.reduce((t, r) => t + r.sale_tax, 0) };
}
