import { describe, it, expect } from "vitest";
import { sidebarSection, ENVELOPE_LABELS, categoryOf } from "../utils";
import { formatPerf } from "../utils/accountRows";

describe("sidebarSection", () => {
  it("routes investment vs livret envelopes", () => {
    for (const t of ["pea","pea_pme","cto","per","pee","assurance_vie"] as const)
      expect(sidebarSection(t)).toBe("investissements");
    for (const t of ["livret_a","ldds","lep","pel","other"] as const)
      expect(sidebarSection(t)).toBe("livrets");
  });
});
describe("labels & category", () => {
  it("has CTO/PEL labels and categories", () => {
    expect(ENVELOPE_LABELS.cto).toBe("CTO");
    expect(ENVELOPE_LABELS.pel).toBe("PEL");
    expect(categoryOf("cto")).toBe("market");
    expect(categoryOf("pel")).toBe("safe");
  });
});
describe("formatPerf", () => {
  const money = (n: number) => `${n.toFixed(0)} €`;
  it("pct/eur/—", () => {
    expect(formatPerf(640, 10000, "pct", money, "EUR")).toMatch(/6[.,]4\s?%/);
    expect(formatPerf(640, 10000, "eur", money, "EUR")).toMatch(/640/);
    expect(formatPerf(0, 0, "pct", money, "EUR")).toBe("—");
  });
});
