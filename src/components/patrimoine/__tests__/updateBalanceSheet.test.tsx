import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Account, Entry, OperationRecord } from "../../../types";

// « Mettre à jour » (données FICTIVES) : un même relevé se compte comme dans le
// point (audit du 23/11/2026, F2). De 20 654,80 à 21 000 sur un livret, le
// point écrivait 345,20 de versement, la feuille 0 de versé (345,20 d'intérêts).
const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { UpdateBalanceSheet } from "../AccountSheets";

const livret: Account = { id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} };
const av: Account = { ...livret, id: "av", label: "Assurance-vie", envelope_type: "assurance_vie" };
const pea: Account = { ...livret, id: "pea", label: "PEA", envelope_type: "pea" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 19, 45));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "apply_operation" ? [{ id: "op-new" }] : true));
});

const flat = (s: string) => s.replace(/[\s  ]+/g, " ");
const balanceField = () => screen.getByLabelText(/^(Solde|Liquidités) au/);
const versed = () => flat((screen.getByLabelText(/Dont versé/) as HTMLInputElement).value);
async function save() {
  await act(async () => {
    fireEvent.submit(document.getElementById("update-form")!);
  });
  const call = invokeMock.mock.calls.find(([c]) => c === "apply_operation");
  return call?.[1].ops[0];
}

describe("« Mettre à jour » : « Dont versé » proposé comme dans le point", () => {
  it("livret : l'écart est proposé en versement, et c'est lui qui part", async () => {
    render(<UpdateBalanceSheet account={livret} cash={20654.8} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    expect(versed()).toBe("");
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "21 000" } });
    expect(versed()).toBe("345,20");
    expect(await save()).toMatchObject({ kind: "releve", balance: 21000, contribution: 345.2 });
  });

  it("livret : une baisse est proposée en retrait", () => {
    render(<UpdateBalanceSheet account={livret} cash={20654.8} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "20 454,80" } });
    expect(versed()).toBe("-200,00");
  });

  it("ce que l'on tape dans « Dont versé » reste, même si le solde change ensuite", async () => {
    render(<UpdateBalanceSheet account={livret} cash={20654.8} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "21 000" } });
    fireEvent.change(screen.getByLabelText(/Dont versé/), { target: { value: "300" } });
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "21 100" } });
    expect(versed()).toBe("300");
    expect(await save()).toMatchObject({ balance: 21100, contribution: 300 });
  });

  it("livret relevé avant le 1er janvier : intérêts possibles, rien n'est proposé", async () => {
    render(<UpdateBalanceSheet account={livret} cash={20654.8} lastDate="2025-12-03" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "21 000" } });
    expect(versed()).toBe("");
    expect(await save()).toMatchObject({ contribution: 0 });
  });

  it("assurance-vie sans versement régulier : écart ambigu, rien n'est proposé", async () => {
    render(<UpdateBalanceSheet account={av} cash={19960} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(balanceField(), { target: { value: "20 400" } });
    expect(versed()).toBe("");
    expect(await save()).toMatchObject({ contribution: 0 });
  });

  it("assurance-vie avec un versement régulier : ce versement est proposé, pas l'écart", () => {
    const entries: Entry[] = ["2026-07-05", "2026-08-05", "2026-09-05", "2026-10-03"].map((date, i) => ({
      id: `e${i}`, account_id: "av", date, contribution: 300, balance: 19000 + i * 300,
    }));
    render(<UpdateBalanceSheet account={av} cash={19960} lastDate="2026-10-03" entries={entries} currency="EUR" onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(balanceField(), { target: { value: "20 400" } });
    expect(versed()).toBe("300,00");
  });

  it("compte à lignes : la hausse des liquidités est proposée en versement, une baisse n'en est pas un", () => {
    render(<UpdateBalanceSheet account={pea} cash={500} lastDate="2026-10-03" hasLines currency="EUR" onClose={() => {}} onDone={() => {}} />);
    const cash = screen.getByLabelText(/Liquidités au/);
    fireEvent.change(cash, { target: { value: "800" } });
    expect(versed()).toBe("300,00");
    fireEvent.change(cash, { target: { value: "200" } });
    expect(versed()).toBe("");
  });

  it("modifier un relevé : le versé enregistré reste tel quel", () => {
    const record: OperationRecord = {
      id: "op-old", kind: "releve", date: "2026-11-02", account_id: "livret",
      request: { kind: "releve", account_id: "livret", date: "2026-11-02", balance: 1200, contribution: 50, deductible: false },
      effects: [], created_at: "", modified_at: "",
    };
    render(<UpdateBalanceSheet account={livret} cash={1200} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} editing={{ record, cashDelta: 200 }} />);
    expect(versed()).toBe("50");
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "1 300" } });
    expect(versed()).toBe("50");
  });
});

describe("« Mettre à jour » : le même chiffre porte le même nom que dans le point (audit S2)", () => {
  it("assurance-vie sans ligne : « Solde », comme le point", () => {
    render(<UpdateBalanceSheet account={av} cash={19960} lastDate="2026-10-03" currency="EUR" onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Mettre à jour le solde" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Solde au/)).toBeInTheDocument();
  });

  it("compte à lignes : « Liquidités »", () => {
    render(<UpdateBalanceSheet account={pea} cash={500} lastDate="2026-10-03" hasLines currency="EUR" onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Mettre à jour les liquidités" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Liquidités au/)).toBeInTheDocument();
  });
});
