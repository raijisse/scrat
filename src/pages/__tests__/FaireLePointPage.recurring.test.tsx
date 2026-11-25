import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Entry, RecurringPlan } from "../../types";

/**
 * S1 : ce qui revient se programme d'un geste. Sous le solde, « 300 € chaque
 * mois · Programmer » ouvre le programme pré-rempli ; un PER trimestriel se
 * programme tous les 3 mois. Rien n'est proposé quand un programme existe.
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

const account = (id: string, label: string, envelope_type: Account["envelope_type"]): Account =>
  ({ id, label, envelope_type, initial_balance: 0, target: 0, color: "", target_history: {} }) as Account;
const months = (accountId: string, dates: string[], amount: number): Entry[] =>
  dates.map((date, i) => ({ id: `${accountId}${i}`, account_id: accountId, date, balance: amount * (i + 1), contribution: amount }));
const reload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 25, 10));
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { plan?: object }) => (cmd === "add_plan" ? { id: "nouveau", ...args.plan } : true));
  reload.mockReset().mockResolvedValue({});
  mockData = {
    everLoaded: true,
    profiles: [{ id: "camille", name: "Camille", color: "" }],
    currentProfile: "camille",
    currency: "EUR",
    accounts: [account("livret", "Livret A", "livret_a"), account("per", "PER Linxea", "per")],
    entries: [
      ...months("livret", ["2026-08-03", "2026-09-03", "2026-10-03"], 300),
      ...months("per", ["2026-03-03", "2026-06-03", "2026-09-03"], 200),
    ],
    allPositions: [], portfolios: {}, properties: [], propertyUpdates: [], envelopeSummaries: [], operations: [], dividendsReceived: [],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 3000 }, ultimateTarget: null,
    plans: [], dueOccurrences: [],
    reload,
  };
});

const renderPage = () => render(<MemoryRouter><ToastProvider><FaireLePointPage /></ToastProvider></MemoryRouter>);
const toStep = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
  while (!screen.queryByRole("heading", { name })) fireEvent.click(screen.getByRole("button", { name: "Passer" }));
};

describe("S1 — « Programmer ? » sur ce qui revient", () => {
  it("Livret A : « 300 € chaque mois · Programmer » ouvre le programme pré-rempli, une requête", async () => {
    renderPage();
    toStep("Livret A");
    expect(screen.getByText(/chaque mois/).closest(".pt-hint")).toHaveTextContent(/300\s?€ chaque mois/);
    fireEvent.click(screen.getByRole("button", { name: "Programmer" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByLabelText("Montant par mois")).toHaveValue("300");
    expect(within(sheet).getByLabelText("Fréquence")).toHaveValue("1");
    expect(within(sheet).getByLabelText("Jour")).toHaveValue("3");
    await act(async () => fireEvent.click(within(sheet).getByRole("button", { name: "Enregistrer" })));
    expect(invokeMock).toHaveBeenCalledWith("add_plan", {
      profileId: "camille",
      plan: {
        account_id: "livret", kind: "deposit", amount: 300, day_of_month: 3, start_date: "2026-12-03", end_date: null, paused: false,
        position_id: null, fees: { fixed: 0, pct: 0, min: 0 }, label: "",
      },
    });
    expect(reload).toHaveBeenCalled();
  });

  it("PER : « 200 € chaque trimestre », programmé tous les 3 mois à partir de la prochaine échéance", async () => {
    renderPage();
    toStep("PER Linxea");
    expect(screen.getByText(/chaque trimestre/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Programmer" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByLabelText("Montant par échéance")).toHaveValue("200");
    expect(within(sheet).getByLabelText("Fréquence")).toHaveValue("3");
    await act(async () => fireEvent.click(within(sheet).getByRole("button", { name: "Enregistrer" })));
    expect(invokeMock).toHaveBeenCalledWith("add_plan", expect.objectContaining({
      plan: expect.objectContaining({ account_id: "per", amount: 200, every_months: 3, day_of_month: 3, start_date: "2026-12-03" }),
    }));
  });

  it("un programme existe déjà sur le compte : rien n'est proposé", () => {
    mockData.plans = [{ id: "p", account_id: "livret", kind: "deposit", amount: 300, day_of_month: 3, start_date: "2026-01-03", paused: false } as RecurringPlan];
    renderPage();
    toStep("Livret A");
    expect(screen.queryByRole("button", { name: "Programmer" })).toBeNull();
  });
});
