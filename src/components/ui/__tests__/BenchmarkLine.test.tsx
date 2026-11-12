import { describe, it, expect, beforeEach } from "vitest";
import { act, render } from "@testing-library/react";
import { BenchmarkLine } from "../BenchmarkLine";
import { setStoredBenchmark } from "../../../utils/benchmark";
import { fmtPct } from "../../../utils/format";
import type { PerfStat } from "../../../types";

const sp = (s: string | null | undefined) => (s ?? "").replace(/[  ]/g, " ");

const stat: PerfStat = {
  gain_eur: 600, gain_pct: 10, return_cumulative: 9.6, return_annualized: 9.6, return_span_days: 365,
  benchmarks: {
    "CW8.PA": { value_end: 2100, gain_eur: 600, return_cumulative: 18.4, return_annualized: 18.4 },
    "PSP5.PA": { value_end: 2000, gain_eur: 500, return_cumulative: -2.1, return_annualized: -2.1 },
  },
};

beforeEach(() => localStorage.clear());

describe("BenchmarkLine — « Indice : +X % sur la même période »", () => {
  it("MSCI World par défaut, cumulé, même période", () => {
    const { container } = render(<BenchmarkLine stat={stat} />);
    expect(sp(container.textContent)).toContain("MSCI World : +18,4 % sur la même période");
  });

  it("suit l'indice choisi dans Réglages", () => {
    const { container } = render(<BenchmarkLine stat={stat} />);
    act(() => setStoredBenchmark("PSP5.PA"));
    expect(sp(container.textContent)).toContain(`S&P 500 : ${sp(fmtPct(-2.1, { signed: true }))} sur la même période`);
  });

  it("rien quand l'indice choisi n'est pas mesuré", () => {
    setStoredBenchmark("CAC.PA");
    const { container } = render(<BenchmarkLine stat={stat} />);
    expect(container.textContent).toBe("");
    const none = render(<BenchmarkLine stat={{ gain_eur: 0, gain_pct: null }} />);
    expect(none.container.textContent).toBe("");
  });
});
