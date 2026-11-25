import type { Allocation, AssetClass, Rebalance, RebalanceRow } from "../types";

/**
 * Allocation cible en vue foyer (lot D, P5). Règle : la cible du foyer est la
 * somme des cibles de chacun, en euros ; une personne sans cible compte pour
 * sa répartition actuelle (écart nul). L'écart et l'impôt du foyer sont donc
 * la somme de ceux de chacun, et chacun vend dans ses propres enveloppes.
 * Sans cible chez personne : null.
 */
export function mergeRebalance(allocs: Allocation[]): Rebalance | null {
  if (!allocs.some((a) => a.rebalance)) return null;
  const rows = new Map<AssetClass, { amount: number; gap: number; sale_tax: number }>();
  let base = 0;
  const add = (cls: AssetClass, amount: number, gap: number, tax: number) => {
    const r = rows.get(cls) ?? { amount: 0, gap: 0, sale_tax: 0 };
    rows.set(cls, { amount: r.amount + amount, gap: r.gap + gap, sale_tax: r.sale_tax + tax });
  };
  for (const a of allocs) {
    if (a.rebalance) {
      base += a.rebalance.base;
      for (const r of a.rebalance.rows) add(r.asset_class, r.amount, r.gap, r.sale_tax);
    } else {
      for (const s of a.slices) {
        if (s.asset_class === "real_estate") continue;
        base += s.amount;
        add(s.asset_class, s.amount, 0, 0);
      }
    }
  }
  const out: RebalanceRow[] = [...rows.entries()].map(([asset_class, r]) => ({
    asset_class,
    amount: r.amount,
    pct: base > 0 ? (r.amount / base) * 100 : 0,
    target_pct: base > 0 ? ((r.amount - r.gap) / base) * 100 : 0,
    gap: r.gap,
    sale_tax: r.sale_tax,
  }));
  out.sort((a, b) => b.target_pct - a.target_pct || b.amount - a.amount);
  return { base, rows: out, sale_tax: out.reduce((t, r) => t + r.sale_tax, 0) };
}
