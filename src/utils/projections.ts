import type { Projection, Property, PropertyUpdate } from "../types";

export interface YearlyCheckpoint {
  year: number;
  projected: number;
}

export function computeYearlyCheckpoints(
  currentNetWorth: number,
  monthlyAvg: number,
  target: number,
): YearlyCheckpoint[] {
  const now = new Date();
  const currentYear = now.getFullYear();
  const checkpoints: YearlyCheckpoint[] = [];
  if (monthlyAvg <= 0) return checkpoints;
  let accumulated = currentNetWorth;
  for (let y = currentYear; accumulated < target && y <= currentYear + 20; y++) {
    const monthsInYear = y === currentYear ? (12 - now.getMonth()) : 12;
    accumulated += monthlyAvg * monthsInYear;
    checkpoints.push({ year: y, projected: Math.min(accumulated, target) });
    if (accumulated >= target) break;
  }
  return checkpoints;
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
