import { describe, it, expect, beforeEach } from "vitest";
import {
  BENCHMARKS, BENCHMARK_KEY, benchmarkOf, benchmarksFor, getStoredBenchmark, mergeLevels, replayBenchmark, setStoredBenchmark,
} from "../benchmark";
import { computePeriodPerf } from "../householdPerf";
import type { Account, DailyPoint, Entry, PerfStat } from "../../types";

describe("replayBenchmark (port de benchmark.rs::replay)", () => {
  it("un apport suit l'indice", () => {
    const b = replayBenchmark([["2025-01-01", -1000], ["2026-01-01", 1234]], { "2025-01-01": 100, "2026-01-01": 110 })!;
    expect(b.value_end).toBeCloseTo(1100, 6);
    expect(b.gain_eur).toBeCloseTo(100, 6);
    expect(b.return_cumulative!).toBeCloseTo(10, 3);
  });

  it("chaque apport achète au niveau de sa date, un retrait vend", () => {
    const lv = { "2025-01-01": 100, "2025-07-01": 200, "2025-10-01": 200, "2026-01-01": 200 };
    const b = replayBenchmark(
      [["2025-01-01", -1000], ["2025-07-01", -1000], ["2025-10-01", 400], ["2026-01-01", 0]],
      lv,
    )!;
    // 10 + 5 − 2 = 13 parts à 200
    expect(b.value_end).toBeCloseTo(2600, 6);
    expect(b.gain_eur).toBeCloseTo(1000, 6);
  });

  it("une date sans niveau → null (rien d'inventé)", () => {
    expect(replayBenchmark([["2025-01-01", -1000], ["2026-01-01", 1]], { "2026-01-01": 110 })).toBeNull();
    expect(replayBenchmark([["2025-01-01", -1000], ["2026-01-01", 1]], { "2025-01-01": 110 })).toBeNull();
  });

  it("sans apport → null", () => {
    expect(replayBenchmark([["2025-01-01", 0], ["2026-01-01", 0]], { "2026-01-01": 1 })).toBeNull();
    expect(replayBenchmark([], {})).toBeNull();
  });
});

describe("benchmarksFor / mergeLevels", () => {
  it("un résultat par indice qui a ses niveaux", () => {
    const out = benchmarksFor([["2025-01-01", -1000], ["2026-01-01", 1]], {
      "CW8.PA": { "2025-01-01": 100, "2026-01-01": 120 },
      "PSP5.PA": {},
    });
    expect(Object.keys(out)).toEqual(["CW8.PA"]);
  });

  it("fusionne les niveaux de plusieurs profils par indice", () => {
    expect(mergeLevels([{ "CW8.PA": { "2025-01-01": 100 } }, { "CW8.PA": { "2025-02-01": 101 } }, undefined])).toEqual({
      "CW8.PA": { "2025-01-01": 100, "2025-02-01": 101 },
    });
  });
});

describe("indice choisi (propre à l'appareil)", () => {
  beforeEach(() => localStorage.clear());

  it("MSCI World par défaut, puis le choix mémorisé", () => {
    expect(getStoredBenchmark()).toBe("CW8.PA");
    setStoredBenchmark("PSP5.PA");
    expect(localStorage.getItem(BENCHMARK_KEY)).toBe("PSP5.PA");
    expect(getStoredBenchmark()).toBe("PSP5.PA");
  });

  it("une valeur inconnue retombe sur le défaut", () => {
    localStorage.setItem(BENCHMARK_KEY, "XXX");
    expect(getStoredBenchmark()).toBe("CW8.PA");
    expect(BENCHMARKS.map((b) => b.ticker)).toEqual(["CW8.PA", "CAC.PA", "PSP5.PA"]);
  });

  it("benchmarkOf lit la comparaison de l'indice choisi, si mesurée", () => {
    const stat: PerfStat = {
      gain_eur: 0, gain_pct: null,
      benchmarks: { "CW8.PA": { value_end: 1, gain_eur: 0, return_cumulative: 12.3, return_annualized: 5 } },
    };
    expect(benchmarkOf(stat, "CW8.PA")?.return_cumulative).toBe(12.3);
    expect(benchmarkOf(stat, "CAC.PA")).toBeNull();
    expect(benchmarkOf(null, "CW8.PA")).toBeNull();
    expect(benchmarkOf({ ...stat, benchmarks: { "CW8.PA": { value_end: 1, gain_eur: 0, return_cumulative: null, return_annualized: null } } }, "CW8.PA")).toBeNull();
  });
});

describe("computePeriodPerf rejoue les flux du foyer sur les indices", () => {
  const acc = (id: string): Account => ({
    id, label: id, initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "pea",
  });
  const entry = (account_id: string, date: string, contribution: number): Entry => ({
    id: `${account_id}-${date}`, account_id, date, contribution, balance: 0,
  });
  const flat = (start: string, end: string, value: number): DailyPoint[] => {
    const out: DailyPoint[] = [];
    for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
      out.push({ date: new Date(t).toISOString().slice(0, 10), total: value });
    }
    return out;
  };

  it("même calendrier de versements que le rendement, deux profils fusionnés", () => {
    // a:pea 1 000 € dès le 2025-06-11 ; b:pea entre le 2025-12-11 avec 500 €.
    const perf = computePeriodPerf(
      {
        accounts: [acc("a:pea"), acc("b:pea")],
        entries: [entry("a:pea", "2025-06-11", 0)],
        account_history: {
          "a:pea": [...flat("2025-06-11", "2026-06-10", 1000), { date: "2026-06-11", total: 1100 }],
          "b:pea": [...flat("2025-12-11", "2026-06-10", 500), { date: "2026-06-11", total: 550 }],
        },
      },
      { "CW8.PA": { "2025-06-11": 100, "2025-12-11": 125, "2026-06-11": 150 } },
    )!;
    // 10 parts + 4 parts, à 150 → 2 100 €.
    expect(perf.all!.benchmarks!["CW8.PA"].value_end).toBeCloseTo(2100, 6);
  });

  it("sans niveaux : aucune comparaison", () => {
    const perf = computePeriodPerf({
      accounts: [acc("a:pea")],
      entries: [],
      account_history: { "a:pea": flat("2025-06-11", "2026-06-11", 1000) },
    })!;
    expect(perf.all!.benchmarks).toBeUndefined();
  });
});
