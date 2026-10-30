import type { Account, AccountProjection, DailyPoint, MonthlySnapshot } from "../types";
import { categoryOf, ENVELOPE_LABELS, sidebarSection } from "../utils";
import { normalizeLabel } from "./mergeProfiles";
import { sumStepHold } from "./stepHold";

export interface AccountRowData {
  account: Account;
  currentBalance: number;
  progressPct: number;
  perfPct: number | null;
  ownerName: string;
  gainEur: number;
  lifetimeVersed: number;
}

export const CATEGORY_LABEL: Record<"safe" | "market" | "retirement", string> = {
  safe: "Sécurisé", market: "Marché", retirement: "Retraite",
};

export function accountPerfPct(current: number, lifetimeVersed: number): number | null {
  if (lifetimeVersed <= 0) return null;
  return ((current - lifetimeVersed) / lifetimeVersed) * 100;
}

export function buildAccountRows(
  accounts: Account[],
  perAccount: AccountProjection[],
  snapshots: MonthlySnapshot[],
  ownerName: string,
): AccountRowData[] {
  return accounts.map((a) => {
    const proj = perAccount.find((p) => p.account_id === a.id);
    const currentBalance = proj?.current_balance ?? a.initial_balance;
    const progressPct = a.target > 0 ? (currentBalance / a.target) * 100 : 0;

    // Lifetime versed: user-curated total_deposits if available, otherwise
    // initial_balance + sum of all snapshot contributions (mirrors AccountCard logic).
    const snapshotContributions = snapshots
      .filter((s) => s.account_id === a.id)
      .reduce((sum, s) => sum + s.total_contributions, 0);
    const lifetimeVersed = a.total_deposits ?? (a.initial_balance + snapshotContributions);
    const perfPct = accountPerfPct(currentBalance, lifetimeVersed);

    const gainEur = currentBalance - lifetimeVersed;
    return { account: a, currentBalance, progressPct, perfPct, ownerName, gainEur, lifetimeVersed };
  });
}

export function formatPerf(
  gain: number,
  versed: number,
  unit: "pct" | "eur",
  money: (n: number, c?: string) => string,
  currency: string,
): string {
  if (versed <= 0) return "—";
  if (unit === "eur") return `${gain >= 0 ? "+" : ""}${money(gain, currency)}`;
  const pct = (gain / versed) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1).replace(".", ",")} %`;
}

export function groupRowsByCategory(rows: AccountRowData[]): { key: "safe" | "market" | "retirement"; label: string; rows: AccountRowData[]; subtotal: number }[] {
  const order: ("safe" | "market" | "retirement")[] = ["safe", "market", "retirement"];
  return order
    .map((key) => {
      const groupRows = rows.filter((r) => categoryOf(r.account.envelope_type) === key);
      return { key, label: CATEGORY_LABEL[key], rows: groupRows, subtotal: groupRows.reduce((s, r) => s + r.currentBalance, 0) };
    })
    .filter((g) => g.rows.length > 0);
}

/** Cumul : une ligne par type d'enveloppe (« PEA » = somme de tous les PEA).
 *  « Autre » et la section crypto n'ont pas de type parlant : on y regroupe par
 *  libellé normalisé. Ordre = première apparition ; sparkline = somme step-hold ;
 *  objectif = somme des objectifs du groupe. */
export function aggregateRows(
  rows: AccountRowData[],
  histories: Record<string, DailyPoint[]>,
): { rows: AccountRowData[]; histories: Record<string, DailyPoint[]> } {
  const groups = new Map<string, { id: string; label: string; members: AccountRowData[] }>();
  for (const r of rows) {
    const { account } = r;
    const byLabel = account.envelope_type === "other" || sidebarSection(account) === "crypto";
    const key = byLabel ? `agg:label:${normalizeLabel(account.label)}` : `agg:${account.envelope_type}`;
    const label = byLabel ? account.label : ENVELOPE_LABELS[account.envelope_type];
    const g = groups.get(key);
    if (g) g.members.push(r);
    else groups.set(key, { id: key, label, members: [r] });
  }

  const outRows: AccountRowData[] = [];
  const outHistories: Record<string, DailyPoint[]> = {};
  for (const { id, label, members } of groups.values()) {
    const sum = (f: (r: AccountRowData) => number) => members.reduce((t, r) => t + f(r), 0);
    const currentBalance = sum((r) => r.currentBalance);
    const lifetimeVersed = sum((r) => r.lifetimeVersed);
    const target = sum((r) => r.account.target);
    outRows.push({
      account: { ...members[0].account, id, label, target },
      currentBalance,
      progressPct: target > 0 ? (currentBalance / target) * 100 : 0,
      perfPct: accountPerfPct(currentBalance, lifetimeVersed),
      ownerName: members.length > 1 ? `${members.length} comptes` : "",
      gainEur: sum((r) => r.gainEur),
      lifetimeVersed,
    });
    const series = members.map((r) => histories[r.account.id]).filter((h): h is DailyPoint[] => !!h);
    if (series.length > 0) outHistories[id] = sumStepHold(series);
  }
  return { rows: outRows, histories: outHistories };
}
