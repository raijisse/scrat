import { useSyncExternalStore } from "react";
import type { BenchmarkLevels, BenchmarkStat, PerfStat } from "../types";
import { xirr } from "./householdPerf";

/**
 * Comparaison à un indice : les mêmes flux qu'un rendement rejoués sur un ETF
 * en euros (dividendes réinvestis). Le serveur le fait pour chaque profil
 * (src-tauri/src/benchmark.rs) ; ce module en est le port pour ce que le
 * front recalcule lui-même (foyer fusionné, fenêtres 1M/3M/1A d'un compte),
 * à partir des niveaux publiés dans `benchmark_levels`.
 */

export interface BenchmarkIndex {
  ticker: string;
  /** Nom court affiché : « MSCI World ». */
  label: string;
  /** Ce qui est vraiment rejoué (infobulle). */
  detail: string;
}

/** Mêmes tickers que BENCHMARK_TICKERS (benchmark.rs), dans le même ordre. */
export const BENCHMARKS: BenchmarkIndex[] = [
  { ticker: "CW8.PA", label: "MSCI World", detail: "ETF Amundi MSCI World (CW8)" },
  { ticker: "CAC.PA", label: "CAC 40", detail: "ETF Amundi CAC 40 (CAC), dividendes réinvestis" },
  { ticker: "PSP5.PA", label: "S&P 500", detail: "ETF Amundi PEA S&P 500 (PSP5), en euros" },
];

export const DEFAULT_BENCHMARK = "CW8.PA";
export const BENCHMARK_KEY = "scrat.benchmark";

const DAY_MS = 86_400_000;
const toDay = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;

/**
 * Rejoue des flux XIRR (apports négatifs, dernier flux = valeur finale à la
 * date de fin) sur des niveaux d'indice. null si un apport tombe un jour sans
 * niveau, ou s'il n'y a aucun apport net.
 */
export function replayBenchmark(flows: [string, number][], levels: Record<string, number>): BenchmarkStat | null {
  if (flows.length === 0) return null;
  const [end] = flows[flows.length - 1];
  let units = 0;
  let putIn = 0;
  const cfs: [string, number][] = [];
  for (const [date, cf] of flows.slice(0, -1)) {
    if (cf === 0) continue;
    const level = levels[date];
    if (level == null) return null;
    units += -cf / level;
    putIn += -cf;
    cfs.push([date, cf]);
  }
  const endLevel = levels[end];
  if (putIn <= 0 || cfs.length === 0 || endLevel == null) return null;
  const valueEnd = units * endLevel;
  if (valueEnd < 0) return null;
  cfs.push([end, valueEnd]);
  const raw = xirr(cfs);
  const t0 = Math.min(...cfs.map(([d]) => toDay(d)));
  const years = (toDay(end) - t0) / 365;
  return {
    value_end: valueEnd,
    gain_eur: valueEnd - putIn,
    return_cumulative: raw == null ? null : (Math.pow(1 + raw, years) - 1) * 100,
    return_annualized: raw == null ? null : raw * 100,
  };
}

/** Une comparaison par indice qui a ses niveaux. */
export function benchmarksFor(flows: [string, number][], levels: BenchmarkLevels): Record<string, BenchmarkStat> {
  const out: Record<string, BenchmarkStat> = {};
  for (const [ticker, series] of Object.entries(levels)) {
    const b = replayBenchmark(flows, series);
    if (b) out[ticker] = b;
  }
  return out;
}

/** Union des niveaux de plusieurs profils (foyer) : mêmes indices, dates cumulées. */
export function mergeLevels(parts: (BenchmarkLevels | undefined)[]): BenchmarkLevels {
  const out: BenchmarkLevels = {};
  for (const part of parts) {
    for (const [ticker, series] of Object.entries(part ?? {})) {
      out[ticker] = { ...(out[ticker] ?? {}), ...series };
    }
  }
  return out;
}

/** La comparaison de l'indice choisi, seulement si elle est mesurée. */
export function benchmarkOf(stat: PerfStat | null | undefined, ticker: string): BenchmarkStat | null {
  const b = stat?.benchmarks?.[ticker];
  return b && b.return_cumulative != null && Number.isFinite(b.return_cumulative) ? b : null;
}

export function indexOf(ticker: string): BenchmarkIndex {
  return BENCHMARKS.find((b) => b.ticker === ticker) ?? BENCHMARKS[0];
}

// ── Indice choisi : propre à l'appareil (localStorage), partagé entre écrans ──

const subscribers = new Set<() => void>();

export function getStoredBenchmark(): string {
  try {
    const raw = localStorage.getItem(BENCHMARK_KEY);
    return BENCHMARKS.some((b) => b.ticker === raw) ? (raw as string) : DEFAULT_BENCHMARK;
  } catch {
    return DEFAULT_BENCHMARK;
  }
}

export function setStoredBenchmark(ticker: string): void {
  try {
    localStorage.setItem(BENCHMARK_KEY, ticker);
  } catch {
    // stockage indisponible : le choix vaut pour la session
  }
  subscribers.forEach((cb) => cb());
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

export function useBenchmark(): [string, (ticker: string) => void] {
  const ticker = useSyncExternalStore(subscribe, getStoredBenchmark, () => DEFAULT_BENCHMARK);
  return [ticker, setStoredBenchmark];
}
