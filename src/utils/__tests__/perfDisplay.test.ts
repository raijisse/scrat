import { describe, it, expect } from "vitest";
import { fmtDayMonth, fmtSince, fmtSpan, perfDisplay } from "../perfDisplay";
import camilleJson from "./fixtures/camille.all.json";
import type { DashboardData } from "../../types";

const camille = camilleJson as unknown as DashboardData;
const TODAY = "2026-11-11";
const sp = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("perfDisplay — règle d'honnêteté du rendement", () => {
  it("PEA de Camille (22 mois) : cumulé par défaut, %/an car > 365 j, depuis la vraie date", () => {
    const d = perfDisplay(camille.account_returns.pea, TODAY);
    expect(d.state).toBe("full");
    if (d.state !== "full") return;
    expect(sp(d.pctText)).toBe("+39,0 %");
    expect(sp(d.annualText!)).toBe("+19,4 %/an");
    expect(d.since).toBe("2025-01-03");
    expect(d.sinceLabel).toBe("3 janv. 2025");
    expect(d.spanLabel).toBe("22 mois");
    expect(d.tone).toBe("pos");
    expect(d.gainEur).toBeCloseTo(5543.55, 2);
  });

  it("2026 (314 j) : pas de %/an, « depuis le 1er janv. 2026 » avec l'année", () => {
    const d = perfDisplay(camille.period_perf.ytd, TODAY);
    if (d.state !== "full") throw new Error(d.state);
    expect(d.annualizedPct).toBeNull();
    expect(d.annualText).toBeNull();
    expect(d.sinceLabel).toBe("1er janv. 2026");
    expect(sp(d.pctText)).toBe("+11,5 %");
  });

  it("exactement 365 jours : toujours pas de %/an", () => {
    const d = perfDisplay(camille.period_perf.y1, TODAY);
    if (d.state !== "full") throw new Error(d.state);
    expect(d.spanDays).toBe(365);
    expect(d.annualText).toBeNull();
  });

  it("perte : ton négatif", () => {
    const d = perfDisplay(camille.period_perf.m1, TODAY);
    if (d.state !== "full") throw new Error(d.state);
    expect(d.tone).toBe("neg");
    expect(sp(d.pctText)).toBe("-0,1 %");
  });

  it("foyer fusionné (taux non additifs) : le gain seul", () => {
    expect(perfDisplay({ gain_eur: 6278.15, gain_pct: 10.2, return_cumulative: null, return_span_days: null }, TODAY)).toEqual({
      state: "gain",
      gainEur: 6278.15,
      tone: "pos",
    });
  });

  it("absent : rien à afficher", () => {
    expect(perfDisplay(undefined, TODAY)).toEqual({ state: "none" });
    expect(perfDisplay(null, TODAY)).toEqual({ state: "none" });
  });
});

describe("fmtSince / fmtDayMonth / fmtSpan", () => {
  it("porte toujours l'année : « 30 mai » se lisait 2025 quand l'année affichée était 2026", () => {
    expect(fmtSince("2026-01-01")).toBe("1er janv. 2026");
    expect(fmtSince("2026-05-30")).toBe("30 mai 2026");
    expect(fmtSince("2025-06-15")).toBe("15 juin 2025");
  });
  it("jour et mois seuls, pour un intervalle qui porte l'année une fois", () => {
    expect(fmtDayMonth("2026-01-01")).toBe("1er janv.");
    expect(fmtDayMonth("2026-11-11")).toBe("11 nov.");
  });
  it("formate la durée", () => {
    expect(fmtSpan(31)).toBe("31 jours");
    expect(fmtSpan(1)).toBe("1 jour");
    expect(fmtSpan(92)).toBe("3 mois");
    expect(fmtSpan(677)).toBe("22 mois");
    expect(fmtSpan(1400)).toBe("4 ans");
  });
});
