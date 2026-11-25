import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Entry, Position } from "../../types";
import { interestDues } from "../../utils/interestDues";

/**
 * S2 et S4 : ce qui est arrivé sur un compte depuis son dernier relevé sans
 * être saisi. Les intérêts du 31/12 d'un livret (dès janvier), un dividende
 * d'une ligne : une puce cochée, comptée dans la saisie, montant modifiable,
 * enregistrée avant le relevé (opération Intérêts, Dividende).
 */

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let mockData: Record<string, unknown>;
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({ scope: { kind: "profile", id: "sam" }, isFoyer: false, members: [{ id: "sam", name: "Sam", color: "" }], summaries: {} }),
  useWriteProfile: () => ({ canWrite: true, profileId: "sam", reason: null, chooseLabel: "", chooseProfile: () => {} }),
}));
import { FaireLePointPage } from "../FaireLePointPage";
import { ToastProvider } from "../../components/ui";
import { stepClock } from "../../components/point/stepGuard";

const account = (id: string, label: string, envelope_type: Account["envelope_type"], initial_balance = 0): Account =>
  ({ id, label, envelope_type, initial_balance, target: 0, color: "", target_history: {} }) as Account;
const ACCOUNTS = [account("lep", "LEP", "lep", 10000), account("cto", "CTO Trade Republic", "cto")];
const ENTRIES: Entry[] = [
  { id: "1", account_id: "lep", date: "2026-01-03", balance: 10300, contribution: 0 },
  { id: "2", account_id: "cto", date: "2026-12-01", balance: 75, contribution: 0 },
];
const LVMH = { id: "mc", account_id: "cto", ticker: "MC.PA", label: "LVMH", shares: 3, avg_cost: 640 } as Position;
const INTEREST = interestDues({ accounts: ACCOUNTS, entries: ENTRIES }, "2027-01-05")[0].amount;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 5, 10));
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { ops?: unknown[] }) =>
    cmd === "apply_operation" ? (args.ops ?? []).map((_, i) => ({ id: `op-${i}` })) : true,
  );
  mockData = {
    everLoaded: true,
    profiles: [{ id: "sam", name: "Sam", color: "" }],
    currentProfile: "sam",
    currency: "EUR",
    accounts: ACCOUNTS,
    entries: ENTRIES,
    allPositions: [LVMH],
    portfolios: { cto: { lines: [{ position: { id: "mc" }, current_price: 600 }] } },
    // Le serveur estime le dividende de décembre (brut) : 3 parts × 5,50 €.
    dividendsReceived: [{ account_id: "cto", ticker: "MC.PA", date: "2026-12-02", amount: 16.5 }],
    operations: [],
    properties: [], propertyUpdates: [], envelopeSummaries: [],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 30000 }, ultimateTarget: null,
    plans: [], dueOccurrences: [],
    reload: vi.fn().mockResolvedValue({}),
  };
});

const renderPage = () => render(<MemoryRouter><ToastProvider><FaireLePointPage /></ToastProvider></MemoryRouter>);
const value = (label: RegExp | string) => (screen.getByLabelText(label) as HTMLInputElement).value.replace(/\s/g, " ");
const save = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Enregistrer" })));
const sent = () => invokeMock.mock.calls.filter(([c]) => c === "apply_operation").map(([, a]) => a.ops);
const toStep = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
  while (!screen.queryByRole("heading", { name })) fireEvent.click(screen.getByRole("button", { name: "Passer" }));
};
const fmt = (n: number) => n.toFixed(2).replace(".", ",");

describe("S2 — les intérêts du 31/12 dans l'étape du livret", () => {
  it("cochés : comptés dans le solde, enregistrés au 31/12 avant le relevé ; le reste de l'écart est versé", async () => {
    renderPage();
    toStep("LEP");
    expect(screen.getByRole("checkbox", { name: "Intérêts 2026" })).toBeChecked();
    expect(value("Montant : Intérêts 2026")).toBe(fmt(INTEREST));
    const prefilled = Math.round((10300 + INTEREST) * 100) / 100;
    expect(value(/Solde au 5 janv/)).toBe(prefilled.toLocaleString("fr-FR", { minimumFractionDigits: 2 }).replace(/\s/g, " "));
    fireEvent.change(screen.getByLabelText(/Solde au 5 janv/), { target: { value: String(prefilled + 100).replace(".", ",") } });
    await save();
    expect(sent()[0]).toEqual([
      { kind: "interest", account_id: "lep", date: "2026-12-31", amount: INTEREST },
      { kind: "releve", account_id: "lep", date: "2027-01-05", balance: prefilled + 100, contribution: 100, deductible: false },
    ]);
  });

  it("le chiffre de la banque remplace l'estimation, et le solde pré-rempli le suit", async () => {
    renderPage();
    toStep("LEP");
    fireEvent.change(screen.getByLabelText("Montant : Intérêts 2026"), { target: { value: "270" } });
    expect(value(/Solde au 5 janv/)).toBe("10 570,00");
    await save();
    expect(sent()[0][0]).toEqual({ kind: "interest", account_id: "lep", date: "2026-12-31", amount: 270 });
  });

  it("décochés : le solde du dernier relevé, une seule opération (le relevé)", async () => {
    renderPage();
    toStep("LEP");
    fireEvent.click(screen.getByRole("checkbox", { name: "Intérêts 2026" }));
    expect(value(/Solde au 5 janv/)).toBe("10 300,00");
    await save();
    expect(sent()[0]).toEqual([expect.objectContaining({ kind: "releve", balance: 10300, contribution: 0 })]);
  });
});

describe("S4 — un dividende tombé sans être saisi", () => {
  it("« Dividende MC.PA » coché, net du PFU : déduit du versé, enregistré comme dividende", async () => {
    renderPage();
    toStep("CTO Trade Republic");
    expect(screen.getByRole("checkbox", { name: "Dividende MC.PA" })).toBeChecked();
    expect(value("Montant : Dividende MC.PA")).toBe("11,32");
    expect(screen.getByText("€ net")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Liquidités au 5 janv/), { target: { value: "186,32" } });
    await save();
    expect(sent()[0]).toEqual([
      { kind: "dividend", account_id: "cto", date: "2026-12-02", amount: 11.32 },
      { kind: "releve", account_id: "cto", date: "2027-01-05", balance: 186.32, contribution: 100, deductible: false },
    ]);
  });

  it("déjà saisi (bouton « Dividende » de la fiche) : rien", () => {
    mockData.operations = [{ id: "d", kind: "dividend", date: "2026-12-04", account_id: "cto" }];
    renderPage();
    toStep("CTO Trade Republic");
    expect(screen.queryByRole("checkbox", { name: "Dividende MC.PA" })).toBeNull();
  });
});
