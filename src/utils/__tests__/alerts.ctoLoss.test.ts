import { describe, it, expect } from "vitest";
import type { OperationRecord, Portfolio } from "../../types";
import { buildInsights } from "../alerts";
import { richToText } from "../richText";

/** Lot B : en décembre, les moins-values latentes des comptes-titres. */
describe("À surveiller — moins-values latentes imputables (décembre)", () => {
  const cto = { id: "cto", label: "CTO", initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "cto" as const };
  const line = (gain: number) => ({ position: { id: `l${gain}`, shares: 10 }, unrealized_gain: gain });
  const sale: OperationRecord = {
    id: "s", kind: "sell", date: "2026-03-02", account_id: "cto",
    request: { kind: "sell", account_id: "cto", date: "2026-03-02", position_id: "p", shares: 10, price: 150 },
    effects: [{ type: "avg_cost", position_id: "p", before: 100, after: 100, basis: 0, shares: 10 }],
    created_at: "2026-03-02T10:00:00Z", modified_at: "2026-03-02T10:00:00Z",
  };
  const data: Parameters<typeof buildInsights>[0] = {
    accounts: [cto], entries: [], positions: [], envelope_summaries: [], maturities: [], ceiling_status: [], tax_savings: [], households: [],
    projection: { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null },
    portfolios: { cto: { lines: [line(-1200), line(800)] } as unknown as Portfolio },
    operations: [sale],
  };
  const money = (x: number, o?: { signed?: boolean }) => `${o?.signed && x > 0 ? "+" : ""}${x} €`;

  it("en décembre : « −X € latents imputables » et le réalisé de l'année", () => {
    const item = buildInsights(data, { today: "2026-12-05", profileId: "camille" }).find((i) => i.id.startsWith("cto-latent-loss"));
    expect(item).toBeDefined();
    expect(richToText(item!.title, money)).toBe("-1200 € latents imputables");
    expect(richToText(item!.body, money)).toBe("Réalisé 2026 : +500 €");
    expect(item!.href).toBe("/patrimoine/cto");
    expect(item!.seenKey).toBe("cto-latent-loss-2026:camille:cto");
  });
  it("vue foyer d'un couple en couple : une ligne par foyer fiscal, la personne nommée", () => {
    const own = (who: string) => ({ ...cto, id: `${who}:cto` });
    const declarants = [{ profile_id: "camille", taxable_income: 40000 }, { profile_id: "sam", taxable_income: 30000 }];
    const foyer = (status?: "cohabiting") => ({
      ...data,
      accounts: [own("camille"), own("sam")],
      portfolios: {
        "camille:cto": { lines: [line(-1200)] } as unknown as Portfolio,
        "sam:cto": { lines: [line(-300)] } as unknown as Portfolio,
      },
      operations: [],
      households: [{ id: "f", label: "Foyer", parts: 2, declarants, status }],
    });
    const profiles = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
    const lines = (d: ReturnType<typeof foyer>) =>
      buildInsights(d, { today: "2026-12-05", profiles }).filter((i) => i.id.startsWith("cto-latent-loss")).map((i) => richToText(i.title, money));
    expect(lines(foyer("cohabiting"))).toEqual(["Camille : -1200 € latents imputables", "Sam : -300 € latents imputables"]);
    // Mariés ou pacsés : un seul foyer fiscal, les moins-values se cumulent.
    expect(lines(foyer())).toEqual(["-1500 € latents imputables"]);
  });

  it("hors décembre, ou sans ligne en perte : rien", () => {
    expect(buildInsights(data, { today: "2026-11-25" }).some((i) => i.id.startsWith("cto-latent-loss"))).toBe(false);
    const gains = { ...data, portfolios: { cto: { lines: [line(800)] } as unknown as Portfolio } };
    expect(buildInsights(gains, { today: "2026-12-05" }).some((i) => i.id.startsWith("cto-latent-loss"))).toBe(false);
  });
});
