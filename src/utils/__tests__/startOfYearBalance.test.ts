import { describe, it, expect } from "vitest";
import { startOfYearBalance } from "../../utils";

describe("startOfYearBalance", () => {
  it("uses the real Dec snapshot for portfolio when present", () => {
    const v = startOfYearBalance("pea", 12500, [], { "2025-12_pea": 9000 },
      [{ account_id: "pea", shares: 100, avg_cost: 50 }]);
    expect(v).toBe(12500 + 9000); // snapshot wins, NOT cost basis (5000)
  });
  it("does NOT add cost basis when there is no Dec snapshot (no double count)", () => {
    const v = startOfYearBalance("pea", 12500, [], {},
      [{ account_id: "pea", shares: 100, avg_cost: 50 }]);
    expect(v).toBe(12500); // portfolio fallback is 0, not 5000
  });
});
