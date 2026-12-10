import { describe, it, expect } from "vitest";
import type { DashboardData } from "../../../types";
import { lastCash } from "../../../utils/cash";
import { livretStreams } from "../../../utils/livrets";
import { withPlans } from "../../../utils/plans";
import camilleRaw from "../../../demo/fixtures/camille.json";
import { memberStreams, projectionMemberOf } from "../useProjectionMembers";

const camille = camilleRaw as unknown as DashboardData;
const today = "2026-12-10";

describe("projectionMemberOf", () => {
  it("builds a member from raw data like the household branch did", () => {
    const m = projectionMemberOf({ id: "camille", name: "Camille", data: camille, writable: true, today });
    const p = withPlans(camille.projection, camille.plans ?? [], today, camille.positions ?? []);
    const rate = camille.projection_interest_enabled && (camille.projection_interest_rate ?? 0.03) > 0 ? (camille.projection_interest_rate ?? 0.03) : null;
    expect(m.id).toBe("camille");
    expect(m.writable).toBe(true);
    expect(m.rate).toBe(rate);
    expect(m.setting).toEqual({ on: !!camille.projection_interest_enabled, rate: camille.projection_interest_rate ?? 0.03 });
    expect(m.projection).toEqual(p.projection);
    expect(m.source).toBe(p.source);
    const cashOf = (id: string) => lastCash(id, camille.entries ?? [], camille.accounts ?? []);
    expect(m.livrets).toEqual(livretStreams(camille.accounts ?? [], p.projection, camille.envelope_summaries ?? [], today, cashOf));
    expect(m.netWorth).toBe(camille.net_worth);
  });

  it("an AV with lines compounds only its cash at the euro-fund rate, like the profile curve", () => {
    // Dernier relevé de l'AV : 4 000 € d'espèces sur un contrat de 19 959,99 €.
    const d: DashboardData = {
      ...camille,
      accounts: camille.accounts.map((a) => (a.id === "av" ? { ...a, euro_fund_rate: 0.025 } : a)),
      entries: [...camille.entries, { id: "av-cash", account_id: "av", date: "2026-12-01", contribution: 0, balance: 4_000 }],
    };
    const m = projectionMemberOf({ id: "camille", name: "Camille", data: d, writable: false, today });
    expect(m.livrets).toContainEqual({ balance: 4_000, monthly: 0, rate: 0.025, ceiling: null });
  });

  it("takes the given setting over the stored one", () => {
    const m = projectionMemberOf({ id: "c", name: "C", data: camille, setting: { on: true, rate: 0.05 }, writable: false, today });
    expect(m.rate).toBe(0.05);
    expect(m.setting).toEqual({ on: true, rate: 0.05 });
  });
});

describe("memberStreams", () => {
  it("savings has no real estate, netWorth keeps it", () => {
    const m = projectionMemberOf({ id: "camille", name: "Camille", data: camille, writable: true, today });
    const { savings, netWorth } = memberStreams(m, new Date(2026, 11, 10));
    expect(savings.realEstateStart).toBe(0);
    expect(savings.realEstateMonthly).toBe(0);
    expect(netWorth.realEstateStart).toBe(m.netWorth?.total_equity ?? 0);
    expect(savings.financialStart).toBe(netWorth.financialStart);
  });
});
