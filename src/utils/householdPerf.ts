import type { BenchmarkLevels, DailyPoint, DashboardData, EnvelopeType, PerfStat, PeriodPerf } from "../types";
import { benchmarksFor } from "./benchmark";

/**
 * Rendement du foyer, calculé comme celui d'un profil : port fidèle de
 * `window_perf` (src-tauri/src/history.rs) appliqué à l'union des comptes
 * d'investissement des profils fusionnés. Le % du foyer est ainsi un XIRR,
 * comme celui de chaque membre (l'ancien ratio gain / base changeait de nature
 * et sortait de l'intervalle des deux profils — finding calc08).
 *
 * Mêmes conventions que le serveur :
 *  - base = valeur des comptes d'investissement (cash + positions), lue dans
 *    `account_history` (série journalière depuis le 1er point du compte) ;
 *  - un compte qui entre dans le suivi PENDANT la fenêtre est un flux externe :
 *    sa 1re valeur compte comme un versement, et seules les contributions
 *    postérieures s'ajoutent ;
 *  - la perf ne démarre pas avant le 1er jour investi (min des 1ers points).
 */

const INVESTMENT: ReadonlySet<EnvelopeType> = new Set<EnvelopeType>([
  "pea", "pea_pme", "cto", "assurance_vie", "per", "pee",
]);

export function isInvestmentEnvelope(t: EnvelopeType): boolean {
  return INVESTMENT.has(t);
}

const DAY_MS = 86_400_000;
const toDay = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;
const fromDay = (d: number) => new Date(d * DAY_MS).toISOString().slice(0, 10);

/** `iso` moins `n` mois, jour borné à la fin du mois cible (= chrono
 *  `checked_sub_months` : 31 mars − 1 mois → 28/29 février). */
export function subMonthsIso(iso: string, n: number): string {
  const y = +iso.slice(0, 4);
  const m = +iso.slice(5, 7) - 1 - n;
  const target = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(+iso.slice(8, 10), lastDay));
  return target.toISOString().slice(0, 10);
}

/** XIRR par bisection sur [−0,999 ; 10], comme history.rs:xirr. null si moins
 *  de 2 flux, tous à la même date, ou pas de changement de signe de la VAN. */
export function xirr(cashflows: [string, number][]): number | null {
  if (cashflows.length < 2) return null;
  const days = cashflows.map(([d]) => toDay(d));
  const t0 = Math.min(...days);
  if (Math.max(...days) === t0) return null;
  const npv = (r: number) =>
    cashflows.reduce((s, [, cf], i) => s + cf / Math.pow(1 + r, (days[i] - t0) / 365), 0);
  let lo = -0.999;
  let hi = 10;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (fLo === 0) return lo;
  if (fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-7 || hi - lo < 1e-9) return mid;
    if (fLo * fMid < 0) hi = mid;
    else { lo = mid; fLo = fMid; }
  }
  return (lo + hi) / 2;
}

interface Track {
  id: string;
  grounded: number;
  last: number;
  byDay: Map<number, number>;
  lastValue: number;
}

function track(id: string, series: DailyPoint[]): Track | null {
  if (series.length === 0) return null;
  const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date));
  const byDay = new Map<number, number>();
  for (const p of sorted) byDay.set(toDay(p.date), p.total);
  return {
    id,
    grounded: toDay(sorted[0].date),
    last: toDay(sorted[sorted.length - 1].date),
    byDay,
    lastValue: sorted[sorted.length - 1].total,
  };
}

/** Valeur d'un compte un jour donné : 0 avant son 1er point (rien d'inventé),
 *  la dernière valeur connue au-delà de sa série (cache d'un profil d'hier). */
function valueAt(t: Track, day: number): number {
  if (day < t.grounded) return 0;
  if (day >= t.last) return t.lastValue;
  const v = t.byDay.get(day);
  if (v !== undefined) return v;
  // trou dans une série journalière : step-hold sur le dernier point connu
  for (let d = day - 1; d >= t.grounded; d--) {
    const prev = t.byDay.get(d);
    if (prev !== undefined) return prev;
  }
  return 0;
}

/**
 * PeriodPerf de données (fusionnées ou non) recalculée côté front. null quand
 * le calcul honnête est impossible : aucun compte d'investissement, ou un
 * compte d'investissement sans série (le serveur l'aurait suivi « à plat » ;
 * on ne sait pas le reproduire, mieux vaut ne rien afficher que l'inventer).
 * Avec `levels` (niveaux publiés par le serveur), chaque fenêtre porte aussi
 * ses flux rejoués sur les indices (cf. utils/benchmark.ts).
 */
export function computePeriodPerf(
  data: Pick<DashboardData, "accounts" | "entries" | "account_history">,
  levels?: BenchmarkLevels,
): PeriodPerf | null {
  const invest = data.accounts.filter((a) => isInvestmentEnvelope(a.envelope_type));
  if (invest.length === 0) return null;
  const tracks: Track[] = [];
  for (const a of invest) {
    const t = track(a.id, data.account_history?.[a.id] ?? []);
    if (!t) return null;
    tracks.push(t);
  }
  const today = Math.max(...tracks.map((t) => t.last));
  const perfStart = Math.min(...tracks.map((t) => t.grounded));
  const entriesOf = new Map<string, { day: number; contribution: number }[]>();
  for (const e of data.entries) {
    const list = entriesOf.get(e.account_id) ?? [];
    list.push({ day: toDay(e.date), contribution: e.contribution });
    entriesOf.set(e.account_id, list);
  }

  const window = (rawStart: number): PerfStat | null => {
    const wStart = Math.max(rawStart, perfStart);
    if (wStart > today) return null;
    const vStart = tracks.reduce((s, t) => s + valueAt(t, wStart), 0);
    const vEnd = tracks.reduce((s, t) => s + valueAt(t, today), 0);
    let versements = 0;
    const cfs: [string, number][] = [[fromDay(wStart), -vStart]];
    for (const t of tracks) {
      const entered = t.grounded > wStart && t.grounded <= today;
      if (entered) {
        const v0 = valueAt(t, t.grounded);
        versements += v0;
        cfs.push([fromDay(t.grounded), -v0]);
      }
      const floor = entered ? t.grounded : wStart;
      for (const e of entriesOf.get(t.id) ?? []) {
        if (e.day > floor && e.day <= today) {
          versements += e.contribution;
          cfs.push([fromDay(e.day), -e.contribution]);
        }
      }
    }
    cfs.push([fromDay(today), vEnd]);
    const gain = vEnd - vStart - versements;
    const raw = xirr(cfs);
    const span = today - wStart;
    const stat: PerfStat = {
      gain_eur: gain,
      gain_pct: vStart > 0 ? (gain / vStart) * 100 : null,
      return_annualized: raw == null ? null : raw * 100,
      return_cumulative: raw == null ? null : (Math.pow(1 + raw, span / 365) - 1) * 100,
      return_span_days: span,
    };
    const benchmarks = levels ? benchmarksFor(cfs, levels) : {};
    if (Object.keys(benchmarks).length > 0) stat.benchmarks = benchmarks;
    return stat;
  };

  const todayIso = fromDay(today);
  return {
    m1: window(toDay(subMonthsIso(todayIso, 1))),
    m3: window(toDay(subMonthsIso(todayIso, 3))),
    y1: window(toDay(subMonthsIso(todayIso, 12))),
    ytd: window(toDay(`${todayIso.slice(0, 4)}-01-01`)),
    all: window(perfStart),
  };
}
