import type { AccountProjection, Entry, PaceMonth, PaceRule } from "../types";

/**
 * Démo : le repérage des mois hors rythme et leur règle (lot D, P3), miroir
 * de src-tauri/src/projection.rs. Les fixtures sont des réponses figées d'un
 * serveur d'avant la règle ; la démo la recalcule sur les mois de leur
 * fenêtre, et après un choix fait à la main.
 */

const K = 3.5;
const RELATIVE = 2;
const MIN_SAMPLE = 4;
const LAGS = [11, 12, 13];

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
}

const mad = (values: number[], med: number) => median(values.map((x) => Math.abs(x - med)));
const high = (v: number, med: number, d: number) => (d > 0 ? (v - med) / (1.4826 * d) > K : med > 0 && v > med * RELATIVE);
const low = (v: number, med: number, d: number) => v < 0 && (d > 0 ? (med - v) / (1.4826 * d) > K : v < med - RELATIVE * Math.abs(med));

function echoes(earlier: number, value: number, med: number, d: number): boolean {
  if (earlier === 0 || Math.sign(earlier) !== Math.sign(value) || Math.abs(earlier) < Math.abs(value) / 2) return false;
  return earlier > 0 ? (med === 0 && d === 0) || high(earlier, med, d) : low(earlier, med, d);
}

const index = (month: string) => +month.slice(0, 4) * 12 + +month.slice(5, 7) - 1;
const key = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

/** Le versement mensuel des mois de la fenêtre (projection.rs `pace_of`). */
export function paceOf(months: PaceMonth[]): number {
  const monthly = months.filter((p) => (p.rule ?? "monthly") === "monthly").map((p) => p.contribution);
  const base = monthly.length ? monthly.reduce((t, x) => t + x, 0) / monthly.length : 0;
  const kept: number[] = [];
  let yearly = 0;
  for (const p of [...months].reverse()) {
    if (p.rule !== "yearly") continue;
    const i = index(p.month);
    if (kept.some((k) => k - i >= 11 && k - i <= 13)) continue;
    kept.push(i);
    yearly += (p.contribution - base) / 12;
  }
  return base + yearly;
}

/** Garde-fou du serveur : tout « une fois », on n'écarte rien. */
function guard(months: PaceMonth[]): void {
  if (months.length > 0 && months.every((p) => p.rule === "once")) {
    for (const p of months) {
      p.rule = "monthly";
      p.excluded = false;
    }
  }
}

/** Repère les mois de la fenêtre, devine leur règle (les choix à la main
 *  restent) et recalcule le rythme du compte. */
export function respot(p: AccountProjection, entries: Entry[]): void {
  const months = p.pace_months ?? [];
  const byMonth = new Map<string, number>();
  for (const e of entries) {
    if (e.account_id !== p.account_id) continue;
    const m = e.date.slice(0, 7);
    byMonth.set(m, (byMonth.get(m) ?? 0) + e.contribution);
  }
  const first = [...byMonth.keys()].sort()[0];
  const firstIndex = first ? index(first) : Infinity;
  const contribs = months.map((m) => m.contribution);
  const detect = contribs.length >= MIN_SAMPLE;
  const med = detect ? median(contribs) : 0;
  const d = detect ? mad(contribs, med) : 0;
  const positives = contribs.filter((c) => c > 0).length;
  for (const pm of months) {
    const c = pm.contribution;
    const auto = detect && (c > 0 ? high(c, med, d) || (med === 0 && d === 0 && positives === 1) : low(c, med, d));
    let guess: PaceRule = "monthly";
    if (auto) {
      const i = index(pm.month);
      guess = LAGS.some((lag) => i - lag >= firstIndex && echoes(byMonth.get(key(i - lag)) ?? 0, c, med, d)) ? "yearly" : "once";
    }
    pm.auto = auto;
    pm.guess = guess;
    if (!pm.manual) pm.rule = guess;
    pm.excluded = pm.rule !== "monthly";
  }
  guard(months);
  p.monthly_avg_contribution = paceOf(months);
}

/** Un choix fait à la main sur un mois (set_pace_override). */
export function choosePace(p: AccountProjection, month: string, rule: PaceRule): boolean {
  const months = p.pace_months ?? [];
  const m = months.find((x) => x.month === month);
  if (!m) return false;
  m.rule = rule;
  m.manual = true;
  m.excluded = rule !== "monthly";
  guard(months);
  p.monthly_avg_contribution = paceOf(months);
  return true;
}
