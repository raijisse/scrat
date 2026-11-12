import { describe, it, expect } from "vitest";
import { categoryOf, CLASS_LABELS, ENVELOPE_LABELS } from "../utils";

describe("envelope helpers", () => {
  it("derives the legacy category from the envelope type", () => {
    expect(categoryOf("livret_a")).toBe("safe");
    expect(categoryOf("ldds")).toBe("safe");
    expect(categoryOf("lep")).toBe("safe");
    expect(categoryOf("pea")).toBe("market");
    expect(categoryOf("pea_pme")).toBe("market");
    expect(categoryOf("assurance_vie")).toBe("market");
    expect(categoryOf("per")).toBe("retirement");
    // PEE = épargne salariale investie en fonds → marché (Régis 2026-06-12)
    expect(categoryOf("pee")).toBe("market");
    expect(categoryOf("other")).toBe("safe");
  });

  it("has a label for every envelope type", () => {
    expect(ENVELOPE_LABELS.livret_a).toBe("Livret A");
    expect(Object.keys(ENVELOPE_LABELS)).toHaveLength(11);
  });

  // La répartition par classe d'actifs affichait « Cash 0 % » : libellés en français.
  it("libellés de classes d'actifs en français", () => {
    expect(CLASS_LABELS.cash).toBe("Liquidités");
    expect(CLASS_LABELS.private_equity).toBe("Capital-investissement");
    for (const l of Object.values(CLASS_LABELS)) expect(l).not.toMatch(/\b(Cash|Private|equity|Stocks|Bonds)\b/);
  });
});
