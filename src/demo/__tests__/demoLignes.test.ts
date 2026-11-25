import { describe, it, expect } from "vitest";
import { createDemoInvoke, type DemoSeed } from "../demoInvoke";
import { DEMO_PROFILES } from "../seed";
import type { DashboardData, OperationRecord, Portfolio, SearchResult } from "../../types";
import camille from "../fixtures/camille.json";
import sam from "../fixtures/sam.json";

const TODAY = "2026-11-25";
const seed = (): DemoSeed => ({
  profiles: DEMO_PROFILES,
  data: { camille: camille as unknown as DashboardData, sam: sam as unknown as DashboardData },
});
const demo = () => createDemoInvoke(seed(), { today: () => TODAY });

describe("démo — assurance-vie en lignes (lot F)", () => {
  it("un vrai ISIN d'UC se cherche : trouvé (Carmignac Patrimoine), ou rien (Carmignac Investissement)", async () => {
    const invoke = demo();
    const found: SearchResult[] = await invoke("search_ticker", { query: "FR0010135103" });
    expect(found.map((r) => r.symbol)).toEqual(["Y9U6.F"]);
    expect(await invoke("search_ticker", { query: "FR0010148981" })).toEqual([]);
  });

  it("une UC sans cotation reste au PRU, puis prend le cours saisi au relevé ; l'annuler le retire", async () => {
    const invoke = demo();
    await invoke("apply_operation", {
      ops: [{ kind: "buy", account_id: "av", date: TODAY, new_line: { ticker: "FR0010148981", label: "Carmignac Investissement A" }, shares: 2, price: 280, paid: false }],
    });
    let pf: Portfolio = await invoke("get_portfolio", { accountId: "av" });
    const line = () => pf.lines.find((l) => l.position.ticker === "FR0010148981")!;
    expect(line().current_price).toBeNull();
    expect(pf.total_value).toBe(560);

    const [op]: OperationRecord[] = await invoke("apply_operation", {
      ops: [{ kind: "releve", account_id: "av", date: TODAY, balance: 19_959.99, contribution: 0, deductible: false, positions: [{ position_id: line().position.id, shares: 2, price: 312.5 }] }],
    });
    expect(op.effects).toContainEqual({ type: "manual_quote", ticker: "FR0010148981", date: TODAY, price: 312.5 });
    pf = await invoke("get_portfolio", { accountId: "av" });
    expect(line().current_price).toBe(312.5);
    expect(line().manual_price_date).toBe(TODAY);
    expect(line().market_value).toBe(625);

    await invoke("delete_operation", { operationId: op.id });
    pf = await invoke("get_portfolio", { accountId: "av" });
    expect(line().current_price).toBeNull();
  });

  it("le taux du fonds euros se garde sur une AV ou un PER, pas ailleurs", async () => {
    const invoke = demo();
    expect(await invoke("set_account_euro_rate", { accountId: "av", rate: 0.025 })).toBe(true);
    const d: DashboardData = await invoke("get_all_data", { profileId: "camille" });
    expect(d.accounts.find((a) => a.id === "av")!.euro_fund_rate).toBe(0.025);
    await expect(invoke("set_account_euro_rate", { accountId: "livret-a", rate: 0.02 })).rejects.toThrow();
    await expect(invoke("set_account_euro_rate", { accountId: "av", rate: 2.5 })).rejects.toThrow();
  });
});
