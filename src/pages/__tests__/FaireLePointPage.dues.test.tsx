import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { DueOccurrence, Entry, Position, RecurringPlan } from "../../types";

/**
 * S7 : les échéances programmées dans le point. À l'étape d'un compte, une
 * échéance due se confirme avant les champs (même écriture que l'accueil) ;
 * l'étape repart alors des données relues et rien n'est compté deux fois.
 */

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let mockData: Record<string, unknown>;
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({ scope: { kind: "profile", id: "camille" }, isFoyer: false, members: [{ id: "camille", name: "Camille", color: "" }], summaries: {} }),
  useWriteProfile: () => ({ canWrite: true, profileId: "camille", reason: null, chooseLabel: "", chooseProfile: () => {} }),
}));
import { FaireLePointPage } from "../FaireLePointPage";
import { ToastProvider } from "../../components/ui";
import { stepClock } from "../../components/point/stepGuard";

const fees = { fixed: 0, pct: 0, min: 0 };
const plan = (id: string, account_id: string, kind: "deposit" | "buy", amount: number, day: number, position_id?: string): RecurringPlan =>
  ({ id, account_id, kind, amount, day_of_month: day, start_date: "2026-06-01", paused: false, fees, label: "", ...(position_id ? { position_id } : {}) }) as RecurringPlan;

const LIVRET_DUE: DueOccurrence = {
  plan_id: "p-livret", account_id: "livret", kind: "deposit", date: "2026-11-05", amount: 200,
  proposal: { price: null, price_date: null, shares: null, fees: 0, cost: 0, remainder: 200 },
};
const AV_DUE: DueOccurrence = {
  plan_id: "p-av", account_id: "av", kind: "deposit", date: "2026-11-10", amount: 150,
  proposal: { price: null, price_date: null, shares: null, fees: 0, cost: 0, remainder: 150 },
};
const PEA_DUE: DueOccurrence = {
  plan_id: "p-pea", account_id: "pea", kind: "buy", date: "2026-11-05", amount: 500,
  proposal: { position_id: "cw8", price: 480, price_date: "2026-11-05", shares: 1, fees: 1.9, cost: 481.9, remainder: 18.1 },
};
const ACCOUNT_DUE_IN_STATEMENT: DueOccurrence = {
  ...LIVRET_DUE, plan_id: "p-old", date: "2026-10-01", covered_by: { kind: "statement", date: "2026-10-03" },
};

const cw8 = (shares: number): Position =>
  ({ id: "cw8", account_id: "pea", ticker: "CW8.PA", label: "MSCI World", shares, avg_cost: 400 }) as Position;

/** Ce que le serveur rend après la confirmation de chaque échéance (opération + entrée). */
const AFTER: Record<string, () => void> = {
  "p-livret": () => {
    mockData.entries = [...(mockData.entries as Entry[]), { id: "d1", account_id: "livret", date: "2026-11-05", balance: 1200, contribution: 200, operation_id: "op-due" }];
  },
  "p-av": () => {
    mockData.entries = [...(mockData.entries as Entry[]), { id: "d2", account_id: "av", date: "2026-11-10", balance: 10150, contribution: 150, operation_id: "op-due" }];
  },
  "p-pea": () => {
    mockData.entries = [...(mockData.entries as Entry[]), { id: "d3", account_id: "pea", date: "2026-11-05", balance: 118.1, contribution: 500, operation_id: "op-due" }];
    mockData.allPositions = [cw8(11)];
  },
};

const reload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 23, 10));
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { planId?: string }) => {
    if (cmd === "apply_operation") return [{ id: "op-new" }];
    if (cmd === "confirm_plan_occurrence") {
      AFTER[args.planId!]();
      mockData.dueOccurrences = (mockData.dueOccurrences as DueOccurrence[]).filter((d) => d.plan_id !== args.planId);
      return { occurrence: { plan_id: args.planId, date: "2026-11-05", status: "confirmed", operation_id: "op-due" }, operation: { id: "op-due" } };
    }
    return true;
  });
  reload.mockReset().mockResolvedValue({});
  const months = ["2026-07-10", "2026-08-10", "2026-09-10", "2026-10-03"];
  mockData = {
    everLoaded: true,
    profiles: [{ id: "camille", name: "Camille", color: "" }],
    currentProfile: "camille",
    currency: "EUR",
    accounts: [
      { id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} },
      { id: "pea", label: "PEA", envelope_type: "pea", initial_balance: 0, target: 0, color: "", target_history: {} },
      { id: "av", label: "Assurance-vie", envelope_type: "assurance_vie", initial_balance: 0, target: 0, color: "", target_history: {} },
    ],
    entries: [
      { id: "1", account_id: "livret", date: "2026-10-03", balance: 1000, contribution: 0 },
      { id: "2", account_id: "pea", date: "2026-10-03", balance: 100, contribution: 0 },
      // AV : un versement programmé de 150 € par mois, relevé chaque mois.
      ...months.map((date, i) => ({ id: `av${i}`, account_id: "av", date, balance: 9550 + 150 * i, contribution: 150 })),
    ],
    allPositions: [cw8(10)],
    portfolios: { pea: { lines: [{ position: { id: "cw8" }, current_price: 480 }] } },
    properties: [], propertyUpdates: [], envelopeSummaries: [],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 15000 }, ultimateTarget: null,
    plans: [plan("p-livret", "livret", "deposit", 200, 5), plan("p-av", "av", "deposit", 150, 10), plan("p-pea", "pea", "buy", 500, 5, "cw8")],
    dueOccurrences: [ACCOUNT_DUE_IN_STATEMENT, LIVRET_DUE, PEA_DUE, AV_DUE],
    reload,
  };
});

const renderPage = () => render(<MemoryRouter><ToastProvider><FaireLePointPage /></ToastProvider></MemoryRouter>);
const due = () => (screen.queryByText("À confirmer")?.closest(".due-card") ?? null) as HTMLElement | null;
/** Valeur d'un champ, espaces fines comprises lues comme des espaces. */
const value = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value.replace(/\s/g, " ");
const confirm = () => act(async () => fireEvent.click(within(due()!).getByRole("button", { name: "Confirmer" })));
const save = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Enregistrer" })));
const releve = () => invokeMock.mock.calls.filter(([c]) => c === "apply_operation").map(([, a]) => a.ops[0]);
const toStep = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
  while (!screen.queryByRole("heading", { name })) fireEvent.click(screen.getByRole("button", { name: "Passer" }));
};

describe("S7 — échéances programmées dans le point", () => {
  it("l'échéance due du compte s'affiche avant les champs ; Confirmer fait la même écriture que l'accueil", async () => {
    renderPage();
    toStep("Livret A");
    const card = due()!;
    expect(card).toBeInTheDocument();
    // Avant les champs ; seule l'échéance à confirmer (celle déjà dans un relevé n'y est pas).
    expect(card.compareDocumentPosition(screen.getByLabelText(/Solde au 23 nov/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(card).getAllByRole("button", { name: "Confirmer" })).toHaveLength(1);
    await confirm();
    expect(invokeMock).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "p-livret", date: "2026-11-05" });
    expect(reload).toHaveBeenCalled();
  });

  it("livret : après confirmation, le solde part de la relecture et le versé ne recompte pas l'échéance", async () => {
    renderPage();
    toStep("Livret A");
    await confirm();
    expect(due()).toBeNull();
    expect(value(/Solde au 23 nov/)).toBe("1 200,00");
    fireEvent.change(screen.getByLabelText(/Solde au 23 nov/), { target: { value: "1300" } });
    await save();
    expect(releve()).toEqual([{ kind: "releve", account_id: "livret", date: "2026-11-23", balance: 1300, contribution: 100, deductible: false }]);
  });

  it("solde tapé avant de confirmer : il reste, le versé est recalculé sans l'échéance", async () => {
    renderPage();
    toStep("Livret A");
    fireEvent.change(screen.getByLabelText(/Solde au 23 nov/), { target: { value: "1300" } });
    // « Dont versé » corrigé à la main (300 : il comptait l'échéance).
    fireEvent.change(screen.getByLabelText(/Dont versé/), { target: { value: "300" } });
    await confirm();
    expect(value(/Solde au 23 nov/)).toBe("1300");
    await save();
    expect(releve()[0]).toMatchObject({ balance: 1300, contribution: 100 });
  });

  it("assurance-vie (versé ambigu) : le versement régulier du mois n'est pas proposé en plus de l'échéance confirmée", async () => {
    renderPage();
    toStep("Assurance-vie");
    await confirm();
    expect(value(/Solde au 23 nov/)).toBe("10 150,00");
    fireEvent.change(screen.getByLabelText(/Solde au 23 nov/), { target: { value: "10 230" } });
    await save();
    // +80 € d'effet marché ; les 150 € versés sont déjà dans l'échéance.
    expect(releve()[0]).toMatchObject({ account_id: "av", balance: 10230, contribution: 0 });
  });

  it("PEA : l'achat confirmé est dans les parts relues ; Enregistrer sans toucher ne le défait pas", async () => {
    renderPage();
    toStep("PEA");
    await confirm();
    expect(invokeMock).toHaveBeenCalledWith("confirm_plan_occurrence", {
      planId: "p-pea", date: "2026-11-05", overrides: { price: 480, shares: 1, fees: 1.9 },
    });
    await save();
    expect(releve()[0]).toMatchObject({ kind: "releve", account_id: "pea", balance: 118.1, contribution: 0 });
    expect(releve()[0].positions ?? []).toEqual([]);
  });

  it("Annuler (le toast de la confirmation) : l'étape revient aux valeurs d'avant", async () => {
    renderPage();
    toStep("Livret A");
    const before = mockData.entries;
    await confirm();
    expect(value(/Solde au 23 nov/)).toBe("1 200,00");
    invokeMock.mockImplementationOnce(async () => {
      mockData.entries = before;
      mockData.dueOccurrences = [LIVRET_DUE];
      return true;
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Annuler" })));
    expect(invokeMock).toHaveBeenCalledWith("delete_operation", { operationId: "op-due" });
    expect(value(/Solde au 23 nov/)).toBe("1 000,00");
    expect(due()).not.toBeNull();
  });

  it("une étape enregistrée ne propose plus l'échéance", async () => {
    renderPage();
    toStep("Livret A");
    await save();
    fireEvent.click(screen.getByRole("button", { name: "Retour" }));
    expect(screen.getByRole("heading", { name: "Livret A" })).toBeInTheDocument();
    expect(due()).toBeNull();
  });
});
