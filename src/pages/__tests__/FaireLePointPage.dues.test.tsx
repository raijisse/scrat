import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { DueOccurrence, Position, RecurringPlan } from "../../types";

/**
 * D1 : les échéances programmées dans le point. L'étape d'un compte s'ouvre
 * avec ses échéances dues déjà comptées (solde, parts) ; Enregistrer les
 * confirme puis écrit le relevé, en une requête. Sans cela, un relevé
 * enregistré sans « Confirmer » contenait l'achat programmé : il était perdu.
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

const reload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 23, 10));
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { planId?: string; confirms?: unknown[]; ops?: unknown[] }) => {
    // Le serveur rend l'opération de chaque échéance confirmée, puis celles des opérations envoyées.
    if (cmd === "apply_operation") {
      return [...(args.confirms ?? []).map((_, i) => ({ id: `op-due-${i}` })), ...(args.ops ?? []).map((_, i) => ({ id: `op-new-${i}` }))];
    }
    if (cmd === "skip_plan_occurrence") {
      mockData.dueOccurrences = (mockData.dueOccurrences as DueOccurrence[]).filter((d) => d.plan_id !== args.planId);
      return { plan_id: args.planId, date: "2026-11-05", status: "skipped" };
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
    allPositions: [cw8(10), { id: "paeem", account_id: "pea", ticker: "PAEEM", label: "Émergents", shares: 2, avg_cost: 20 } as Position],
    portfolios: { pea: { lines: [{ position: { id: "cw8" }, current_price: 480 }, { position: { id: "paeem" }, current_price: 25 }] } },
    properties: [], propertyUpdates: [], envelopeSummaries: [],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 15000 }, ultimateTarget: null,
    plans: [plan("p-livret", "livret", "deposit", 200, 5), plan("p-av", "av", "deposit", 150, 10), plan("p-pea", "pea", "buy", 500, 5, "cw8")],
    dueOccurrences: [ACCOUNT_DUE_IN_STATEMENT, LIVRET_DUE, PEA_DUE, AV_DUE],
    reload,
  };
});

const renderPage = () => render(<MemoryRouter><ToastProvider><FaireLePointPage /></ToastProvider></MemoryRouter>);
const due = () => (screen.queryByText("Inclus au relevé")?.closest(".due-card") ?? null) as HTMLElement | null;
/** Valeur d'un champ, espaces fines comprises lues comme des espaces. */
const value = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value.replace(/\s/g, " ");
const save = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Enregistrer" })));
const sent = () => invokeMock.mock.calls.filter(([c, a]) => c === "apply_operation" && a.ops.length > 0).map(([, a]) => a);
const toStep = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
  while (!screen.queryByRole("heading", { name })) fireEvent.click(screen.getByRole("button", { name: "Passer" }));
};

describe("D1 — échéances programmées dans le point", () => {
  it("l'échéance due du compte s'affiche avant les champs, déjà comptée ; rien à confirmer à part", () => {
    renderPage();
    toStep("Livret A");
    const card = due()!;
    expect(card).toBeInTheDocument();
    // Avant les champs ; seule l'échéance à confirmer (celle déjà dans un relevé n'y est pas).
    expect(card.compareDocumentPosition(screen.getByLabelText(/Solde au 23 nov/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(card).getAllByRole("listitem")).toHaveLength(1);
    expect(within(card).queryByRole("button", { name: "Confirmer" })).toBeNull();
    expect(value(/Solde au 23 nov/)).toBe("1 200,00");
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("Enregistrer sans rien toucher : l'échéance confirmée puis le relevé qui la contient, en une requête", async () => {
    renderPage();
    toStep("Livret A");
    await save();
    expect(invokeMock.mock.calls).toEqual([["apply_operation", {
      profileId: "camille",
      ops: [{ kind: "releve", account_id: "livret", date: "2026-11-23", balance: 1200, contribution: 0, deductible: false }],
      confirms: [{ plan_id: "p-livret", date: "2026-11-05", overrides: {} }],
    }]]);
  });

  it("livret : le versé ne compte que ce qui s'ajoute à l'échéance", async () => {
    renderPage();
    toStep("Livret A");
    fireEvent.change(screen.getByLabelText(/Solde au 23 nov/), { target: { value: "1300" } });
    await save();
    expect(sent()[0].ops).toEqual([{ kind: "releve", account_id: "livret", date: "2026-11-23", balance: 1300, contribution: 100, deductible: false }]);
  });

  it("assurance-vie (versé ambigu) : le versement régulier n'est pas proposé en plus de l'échéance", async () => {
    renderPage();
    toStep("Assurance-vie");
    expect(value(/Solde au 23 nov/)).toBe("10 150,00");
    fireEvent.change(screen.getByLabelText(/Solde au 23 nov/), { target: { value: "10 230" } });
    await save();
    // +80 € d'effet marché ; les 150 € versés le sont par l'échéance.
    expect(sent()[0]).toMatchObject({ ops: [{ account_id: "av", balance: 10230, contribution: 0 }], confirms: [{ plan_id: "p-av" }] });
  });

  it("PEA (le constat de l'audit) : 11 parts et les liquidités à jour ; Enregistrer confirme l'achat affiché", async () => {
    renderPage();
    toStep("PEA");
    expect(value(/Parts de CW8/)).toBe("11");
    expect(value(/Liquidités au 23 nov/)).toBe("118,10");
    await save();
    expect(sent()[0]).toEqual({
      profileId: "camille",
      ops: [{ kind: "releve", account_id: "pea", date: "2026-11-23", balance: 118.1, contribution: 0, deductible: false }],
      confirms: [{ plan_id: "p-pea", date: "2026-11-05", overrides: { price: 480, shares: 1, fees: 1.9 } }],
    });
  });

  it("une correction (parts) change le pré-rempli ; ce qui a été tapé reste", async () => {
    renderPage();
    toStep("PEA");
    fireEvent.change(screen.getByLabelText(/Parts de PAEEM/), { target: { value: "3" } });
    fireEvent.click(within(due()!).getByRole("button", { name: /Corriger/ }));
    fireEvent.change(within(due()!).getByLabelText("Parts"), { target: { value: "0" } });
    // Aucune part achetée : versement seul, les 500 € restent en liquidités.
    expect(value(/Parts de CW8/)).toBe("10");
    expect(value(/Parts de PAEEM/)).toBe("3");
    expect(value(/Liquidités au 23 nov/)).toBe("600,00");
    await save();
    expect(sent()[0].confirms).toEqual([{ plan_id: "p-pea", date: "2026-11-05", overrides: { price: 480, shares: 0, fees: 0 } }]);
  });

  it("« Pas cette fois » : l'échéance est passée tout de suite et l'étape ne la compte plus", async () => {
    renderPage();
    toStep("Livret A");
    await act(async () => fireEvent.click(within(due()!).getByRole("button", { name: "Pas cette fois" })));
    expect(invokeMock).toHaveBeenCalledWith("skip_plan_occurrence", { planId: "p-livret", date: "2026-11-05" });
    expect(reload).toHaveBeenCalled();
    expect(due()).toBeNull();
    expect(value(/Solde au 23 nov/)).toBe("1 000,00");
    await save();
    expect(sent()[0]).toEqual({ profileId: "camille", ops: [expect.objectContaining({ balance: 1000, contribution: 0 })] });
  });

  it("Annuler (le toast) : une requête défait l'achat et le relevé ; l'étape revient, l'échéance comptée", async () => {
    renderPage();
    toStep("PEA");
    await save();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Annuler" })));
    expect(invokeMock).toHaveBeenLastCalledWith("apply_operation", { profileId: "camille", ops: [], replaces: ["op-due-0", "op-new-0"] });
    expect(screen.getByRole("heading", { name: "PEA" })).toBeInTheDocument();
    expect(due()).not.toBeNull();
    expect(value(/Parts de CW8/)).toBe("11");
  });

  it("une étape enregistrée revue : plus de carte ; Enregistrer la remplace avec les mêmes échéances", async () => {
    renderPage();
    toStep("Livret A");
    await save();
    fireEvent.click(screen.getByRole("button", { name: "Retour" }));
    expect(screen.getByRole("heading", { name: "Livret A" })).toBeInTheDocument();
    expect(due()).toBeNull();
    expect(value(/Solde au 23 nov/)).toBe("1 200,00");
    await save();
    expect(sent()[1]).toMatchObject({
      replaces: ["op-due-0", "op-new-0"],
      confirms: [{ plan_id: "p-livret", date: "2026-11-05" }],
      ops: [expect.objectContaining({ balance: 1200, contribution: 0 })],
    });
  });
});
