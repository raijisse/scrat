import type { CeilingStatus, DashboardData, Declarant, Household, SimResult, TaxSaving } from "../types";
import { taxUnits, unitOf } from "../utils/foyerFiscal";

/**
 * Fiscalité du foyer pour la démo : économie d'impôt, plafonds PER et
 * simulateur calculés depuis les foyers en mémoire, par foyer fiscal (couple
 * marié, ou chacun en couple), pour que changer le statut du couple se voie.
 * Copie réduite de src-tauri/src/tax.rs : barème 2026 (LF 2026, revenus 2025)
 * et PASS 2025, sans décote ni plafonnement du quotient familial — les
 * chiffres de la démo restent une illustration.
 */

const BRACKETS: { upTo: number; rate: number }[] = [
  { upTo: 11_600, rate: 0 },
  { upTo: 29_579, rate: 0.11 },
  { upTo: 84_577, rate: 0.3 },
  { upTo: 181_917, rate: 0.41 },
  { upTo: Infinity, rate: 0.45 },
];
const PASS = 47_100;

function taxPerPart(q: number): number {
  let tax = 0;
  let lower = 0;
  for (const b of BRACKETS) {
    if (q <= lower) break;
    tax += (Math.min(q, b.upTo) - lower) * b.rate;
    lower = b.upTo;
  }
  return tax;
}

const taxOf = (income: number, parts: number) => (parts > 0 ? taxPerPart(income / parts) * parts : 0);

function marginalRate(income: number, parts: number): number {
  if (parts <= 0) return 0;
  const q = income / parts;
  let rate = 0;
  let lower = 0;
  for (const b of BRACKETS) {
    if (q > lower) rate = b.rate;
    lower = b.upTo;
  }
  return rate;
}

/** Versements PER déductibles de l'année, sur les comptes PER du déclarant. */
function deductibleOf(d: DashboardData | undefined, year: string): number {
  if (!d) return 0;
  const per = new Set(d.accounts.filter((a) => a.envelope_type === "per").map((a) => a.id));
  return d.entries.reduce((t, e) => (e.deductible && e.contribution > 0 && e.date.startsWith(year) && per.has(e.account_id) ? t + e.contribution : t), 0) + 0;
}

function ceilingOf(d: Declarant): number | null {
  switch (d.ceiling_mode ?? "disabled") {
    case "disabled": return null;
    case "exact": return d.ceiling_amount ?? null;
    case "estimated": return Math.min(Math.max(0.1 * d.taxable_income, 0.1 * PASS), 0.8 * PASS);
  }
}

function saving(unit: Household, data: Record<string, DashboardData>, year: string): TaxSaving {
  const income = unit.declarants.reduce((t, d) => t + d.taxable_income, 0);
  const complete = unit.parts > 0 && unit.declarants.length > 0 && income > 0;
  let consumed = 0;
  const per_declarant = unit.declarants.map((d) => {
    const ded = deductibleOf(data[d.profile_id], year);
    const s = complete ? taxOf(income - consumed, unit.parts) - taxOf(income - consumed - ded, unit.parts) : 0;
    consumed += ded;
    return { profile_id: d.profile_id, deductible: ded, saving: s };
  });
  return {
    household_id: unit.id,
    total_deductible: consumed,
    total_saving: complete ? taxOf(income, unit.parts) - taxOf(income - consumed, unit.parts) : 0,
    per_declarant,
    marginal_rate: marginalRate(income, unit.parts),
    complete,
  };
}

function ceilings(unit: Household, data: Record<string, DashboardData>, year: string): CeilingStatus {
  const per_declarant = unit.declarants.map((d) => {
    const ceiling = ceilingOf(d);
    const used = deductibleOf(data[d.profile_id], year);
    return {
      profile_id: d.profile_id, mode: d.ceiling_mode ?? "disabled", ceiling, used,
      remaining: ceiling == null ? null : Math.max(0, ceiling - used), estimated: d.ceiling_mode === "estimated",
    };
  });
  const tracked = per_declarant.filter((d) => d.ceiling != null);
  const pooled = !!unit.mutualize_ceilings && tracked.length > 0;
  const pool = tracked.reduce((t, d) => t + (d.ceiling ?? 0), 0);
  const used = tracked.reduce((t, d) => t + d.used, 0);
  return {
    household_id: unit.id,
    mutualized: !!unit.mutualize_ceilings,
    per_declarant,
    pool_ceiling: pooled ? pool : null,
    pool_remaining: pooled ? Math.max(0, pool - used) : null,
  };
}

/** Ce que get_all_data renvoie d'un profil : son foyer fiscal seul (commands/mod.rs). */
export function demoTaxes(
  households: Household[], profileId: string, data: Record<string, DashboardData>, year: string,
): Pick<DashboardData, "tax_savings" | "ceiling_status"> {
  const unit = unitOf(households, profileId);
  return unit
    ? { tax_savings: [saving(unit, data, year)], ceiling_status: [ceilings(unit, data, year)] }
    : { tax_savings: [], ceiling_status: [] };
}

/** simulate_per_contribution : `extra` de plus dans le foyer fiscal `unitId`,
 *  plafond restant compris. Foyer inconnu (supprimé) : rien, sans erreur. */
export function demoSimulate(households: Household[], unitId: string, extra: number, data: Record<string, DashboardData>, year: string): SimResult {
  const unit = households.flatMap(taxUnits).find((u) => u.id === unitId);
  const s = unit && saving(unit, data, year);
  if (!unit || !s?.complete) return { saving: 0, marginal_rate: 0, deductible_capped: false };
  const cs = ceilings(unit, data, year);
  const tracked = cs.per_declarant.filter((d) => d.remaining != null);
  const room = cs.mutualized ? cs.pool_remaining : tracked.length ? tracked.reduce((t, d) => t + (d.remaining ?? 0), 0) : null;
  const deductible = room == null ? extra : Math.min(extra, room);
  const base = unit.declarants.reduce((t, d) => t + d.taxable_income, 0) - s.total_deductible;
  return {
    saving: taxOf(base, unit.parts) - taxOf(base - deductible, unit.parts),
    marginal_rate: marginalRate(base - deductible, unit.parts),
    deductible_capped: room != null && extra > room,
  };
}
