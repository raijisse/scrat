import type { Projection, Property, PropertyUpdate } from "../types";

export interface YearlyCheckpoint {
  year: number;
  projected: number;
}

export function computeYearlyCheckpoints(
  currentNetWorth: number,
  monthlyAvg: number,
  target: number,
  annualRate: number = 0,
): YearlyCheckpoint[] {
  const now = new Date();
  const currentYear = now.getFullYear();
  const checkpoints: YearlyCheckpoint[] = [];
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  if (monthlyAvg <= 0 && rm <= 0) return checkpoints;
  let accumulated = currentNetWorth;
  let startMonth = now.getMonth(); // 0-11, on démarre au mois courant
  for (let year = currentYear; accumulated < target && year <= currentYear + 20; year++) {
    for (let m = startMonth; m <= 11; m++) {
      accumulated = accumulated * (1 + rm) + monthlyAvg;
      if (accumulated >= target) break;
    }
    checkpoints.push({ year, projected: Math.min(accumulated, target) });
    if (accumulated >= target) break;
    startMonth = 0;
  }
  return checkpoints;
}

/**
 * Nombre de mois pour atteindre `target` depuis `current`, avec versement
 * mensuel `monthlyAvg` et capitalisation mensuelle au taux annuel `annualRate`.
 * Retourne 0 si déjà atteint, null si hors d'atteinte (> 100 ans) ou pace nul.
 */
export function monthsToTargetWithInterest(
  current: number,
  monthlyAvg: number,
  target: number,
  annualRate: number = 0,
): number | null {
  if (current >= target) return 0;
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  if (monthlyAvg <= 0 && rm <= 0) return null;
  let acc = current;
  for (let m = 1; m <= 1200; m++) {
    acc = acc * (1 + rm) + monthlyAvg;
    if (acc >= target) return m;
  }
  return null;
}

export function computeMonthlyCrdDelta(
  properties: Property[],
  updates: PropertyUpdate[],
): number {
  let totalMonthlyDelta = 0;
  for (const prop of properties) {
    const propUpdates = updates
      .filter((u) => u.property_id === prop.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (propUpdates.length < 2) continue;
    const prev = propUpdates[propUpdates.length - 2];
    const last = propUpdates[propUpdates.length - 1];
    const crdDrop = prev.crd - last.crd;
    if (crdDrop <= 0) continue;
    const d0 = new Date(prev.date);
    const d1 = new Date(last.date);
    const months = (d1.getFullYear() - d0.getFullYear()) * 12 + (d1.getMonth() - d0.getMonth());
    if (months <= 0) continue;
    totalMonthlyDelta += (crdDrop / months) * prop.share;
  }
  return totalMonthlyDelta;
}

export function computeUltimateMonthlyGrowth(
  projection: Projection | null,
  properties: Property[],
  propertyUpdates: PropertyUpdate[],
): number {
  const savingsMonthly = projection
    ? projection.per_account.reduce(
        (sum, a) => sum + a.monthly_avg_contribution + a.monthly_avg_gain,
        0,
      )
    : 0;
  const crdMonthly = computeMonthlyCrdDelta(properties, propertyUpdates);
  return savingsMonthly + crdMonthly;
}
