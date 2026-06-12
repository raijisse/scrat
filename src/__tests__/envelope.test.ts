import { describe, it, expect } from "vitest";
import { categoryOf, ENVELOPE_LABELS } from "../utils";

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
});
