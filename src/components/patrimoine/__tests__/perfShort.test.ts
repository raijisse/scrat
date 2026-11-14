import { describe, it, expect } from "vitest";
import { perfShort } from "../AccountCells";

const NNBSP = " ";

// Liste mobile du Patrimoine : « +39,0 % » seul ne disait pas de quel
// rendement il s'agit (règle §0.3 : le cumulé par défaut, dit comme tel).
describe("perfShort", () => {
  it("rendement suivi : le cumulé, dit « cumulé »", () => {
    const p = perfShort({ kind: "stat", stat: { gain_eur: 5544, gain_pct: 31, return_cumulative: 39.04, return_span_days: 670 } });
    expect(p).toEqual({ text: `+39,0${NNBSP}%`, hint: "cumulé", tone: "pos" });
  });
  it("crypto : plus-value latente vs prix de revient, dite « depuis l'achat »", () => {
    expect(perfShort({ kind: "pru", pct: -14.1, gain: -264 })).toEqual({ text: `-14,1${NNBSP}%`, hint: "depuis l'achat", tone: "neg" });
  });
  it("livret : le taux en vigueur, neutre (ce n'est pas une perf)", () => {
    expect(perfShort({ kind: "rate", rate: 0.017, from: "2026-08-01" })).toEqual({ text: `1,7${NNBSP}%/an`, hint: "", tone: "" });
  });
  it("rien de mesurable : ni chiffre ni mention", () => {
    expect(perfShort({ kind: "none", reason: "regulated", since: null })).toEqual({ text: "", hint: "", tone: "" });
  });
});
