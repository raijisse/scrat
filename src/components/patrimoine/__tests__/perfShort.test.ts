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
  it("crypto : plus-value latente vs prix de revient, dite « latent »", () => {
    expect(perfShort({ kind: "pru", pct: -14.1, gain: -264 })).toEqual({ text: `-14,1${NNBSP}%`, hint: "latent", tone: "neg" });
  });
  it("rien de mesurable : ni chiffre ni mention", () => {
    expect(perfShort({ kind: "none", reason: "regulated", since: null })).toEqual({ text: "", hint: "", tone: "" });
  });
});
