import type { Projection, Property, PropertyUpdate } from "../types";

export interface YearlyCheckpoint {
  year: number;
  projected: number;
}

export interface ProjectionStreams {
  /** Capital financier (livrets, PEA, CTO, PER, PEE, AV…) — capitalise au taux. */
  financialStart: number;
  /** Versements + gains mensuels moyens sur le capital financier. */
  savingsMonthly: number;
  /** Équity immobilière de départ — ne capitalise PAS au taux. */
  realEstateStart: number;
  /** Croissance mensuelle de l'équity immo (réduction du CRD). */
  realEstateMonthly: number;
  /** Objectif patrimonial total. */
  target: number;
  /** Rendement annuel appliqué au SEUL capital financier (0 = linéaire). */
  annualRate?: number;
}

export function computeYearlyCheckpoints(inputs: ProjectionStreams): YearlyCheckpoint[] {
  const { financialStart, savingsMonthly, realEstateStart, realEstateMonthly, target } = inputs;
  const annualRate = inputs.annualRate ?? 0;
  const now = new Date();
  const currentYear = now.getFullYear();
  const checkpoints: YearlyCheckpoint[] = [];
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  // Le financier ne peut croître que via des versements, ou via le taux appliqué à un
  // principal non nul (0 * (1+rm) reste 0) : sans l'un ou l'autre, un taux positif est inerte.
  const financialCanGrow = savingsMonthly > 0 || (financialStart > 0 && rm > 0);
  if (!financialCanGrow && realEstateMonthly <= 0) return checkpoints;
  let financial = financialStart;
  let realEstate = realEstateStart;
  let startMonth = now.getMonth();
  for (let year = currentYear; financial + realEstate < target && year <= currentYear + 20; year++) {
    for (let m = startMonth; m <= 11; m++) {
      financial = financial * (1 + rm) + savingsMonthly;
      realEstate += realEstateMonthly;
      if (financial + realEstate >= target) break;
    }
    checkpoints.push({ year, projected: Math.min(financial + realEstate, target) });
    if (financial + realEstate >= target) break;
    startMonth = 0;
  }
  return checkpoints;
}

/**
 * Nombre de mois pour atteindre `target`. Le capital financier capitalise au
 * taux mensuel `(1+annualRate)^(1/12)-1` et reçoit `savingsMonthly` ; l'immo
 * croît linéairement via `realEstateMonthly` (aucun taux). 0 si déjà atteint,
 * null si hors d'atteinte (> 100 ans) ou progression nulle.
 */
export function monthsToTargetWithInterest(inputs: ProjectionStreams): number | null {
  const { financialStart, savingsMonthly, realEstateStart, realEstateMonthly, target } = inputs;
  const annualRate = inputs.annualRate ?? 0;
  if (financialStart + realEstateStart >= target) return 0;
  const rm = annualRate > 0 ? Math.pow(1 + annualRate, 1 / 12) - 1 : 0;
  const financialCanGrow = savingsMonthly > 0 || (financialStart > 0 && rm > 0);
  if (!financialCanGrow && realEstateMonthly <= 0) return null;
  let financial = financialStart;
  let realEstate = realEstateStart;
  for (let m = 1; m <= 1200; m++) {
    financial = financial * (1 + rm) + savingsMonthly;
    realEstate += realEstateMonthly;
    if (financial + realEstate >= target) return m;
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

/** Rythme mensuel du SEUL capital financier (versements + gains), hors immo. */
export function computeSavingsMonthlyGrowth(projection: Projection | null): number {
  return projection
    ? projection.per_account.reduce(
        (sum, a) => sum + a.monthly_avg_contribution + a.monthly_avg_gain,
        0,
      )
    : 0;
}
