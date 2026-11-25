import { describe, it, expect } from "vitest";
import type { Account, DashboardData, Entry, OperationRecord } from "../../types";
import { interestDues } from "../interestDues";
import camille from "../../demo/fixtures/camille.json";
import sam from "../../demo/fixtures/sam.json";

const lep: Account = { id: "lep", label: "LEP", initial_balance: 10000, target: 0, color: "", target_history: {}, envelope_type: "lep" };
const pea: Account = { ...lep, id: "pea", label: "PEA", envelope_type: "pea" };
const entry = (date: string, balance: number, contribution = 0, operation_id?: string): Entry => ({
  id: `lep@${date}`, account_id: "lep", date, balance, contribution, ...(operation_id ? { operation_id } : {}),
});

describe("S2 — intérêts du 31/12 à confirmer", () => {
  it("dès le 1er janvier : l'année passée, au 31/12, estimée à la quinzaine ; rien avant, rien hors livret réglementé", () => {
    const d = { accounts: [lep, pea], entries: [entry("2026-01-03", 10000)] };
    const [due] = interestDues(d, "2027-01-01");
    expect(due).toMatchObject({ key: "interets:lep:2026", accountId: "lep", year: 2026, date: "2026-12-31" });
    expect(due.amount).toBeGreaterThan(200);
    expect(interestDues(d, "2027-01-01")).toHaveLength(1);
    // En décembre, l'année n'est pas finie : rien (celle d'avant est dans le relevé du 3 janvier).
    expect(interestDues(d, "2026-12-31")).toEqual([]);
  });

  it("déjà comptés : un relevé après le 31/12, ou des intérêts saisis depuis le 1er décembre", () => {
    expect(interestDues({ accounts: [lep], entries: [entry("2026-01-03", 10000), entry("2027-01-04", 10270)] }, "2027-01-10")).toEqual([]);
    const ops: Pick<OperationRecord, "id" | "kind" | "date" | "account_id">[] = [{ id: "i", kind: "interest", date: "2027-01-02", account_id: "lep" }];
    expect(interestDues({ accounts: [lep], entries: [entry("2026-01-03", 10000)], operations: ops }, "2027-01-10")).toEqual([]);
    // Un versement (pas un relevé) après le 31/12 ne les contient pas.
    const deposit: Pick<OperationRecord, "id" | "kind" | "date" | "account_id">[] = [{ id: "v", kind: "deposit", date: "2027-01-05", account_id: "lep" }];
    const entries = [entry("2026-01-03", 10000), entry("2027-01-05", 10100, 100, "v")];
    expect(interestDues({ accounts: [lep], entries, operations: deposit }, "2027-01-10")).toHaveLength(1);
  });

  it("la démo en janvier 2027 : ≈ 934 € pour 2026, Livret A, LDDS et LEP du foyer", () => {
    const all = [camille, sam].flatMap((p) => interestDues(p as unknown as DashboardData, "2027-01-02"));
    expect(all.map((x) => x.accountId).sort()).toEqual(["ldds", "lep", "livret-a", "livret-a"]);
    const total = all.reduce((t, x) => t + x.amount, 0);
    expect(Math.round(total)).toBeGreaterThanOrEqual(930);
    expect(Math.round(total)).toBeLessThanOrEqual(938);
  });
});
