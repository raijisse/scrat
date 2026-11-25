import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Entry } from "../../types";

/**
 * S3 : les comptes hors marché sans mouvement depuis deux relevés sont réunis
 * en une étape finale. « Rien n'a bougé » les relève tous à leur dernier
 * solde ; toucher une ligne la corrige. En foyer, une requête par personne.
 */

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let mockData: Record<string, unknown>;
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({
    scope: { kind: "foyer", householdId: "h" }, isFoyer: true,
    members: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }], summaries: {},
  }),
  useWriteProfile: () => ({ canWrite: true, profileId: "camille", reason: null, chooseLabel: "", chooseProfile: () => {} }),
}));
import { FaireLePointPage } from "../FaireLePointPage";
import { ToastProvider } from "../../components/ui";
import { stepClock } from "../../components/point/stepGuard";

const account = (id: string, label: string, envelope_type: Account["envelope_type"]): Account =>
  ({ id, label, envelope_type, initial_balance: 0, target: 0, color: "", target_history: {} }) as Account;
const entry = (account_id: string, date: string, balance: number, contribution = 0): Entry =>
  ({ id: `${account_id}@${date}`, account_id, date, balance, contribution });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 25, 10));
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { profileId?: string; ops?: unknown[] }) =>
    cmd === "apply_operation" ? (args.ops ?? []).map((_, i) => ({ id: `${args.profileId}-op${i}` })) : true,
  );
  mockData = {
    everLoaded: true,
    profiles: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
    currentProfile: "camille",
    currency: "EUR",
    accounts: [account("camille:livret-a", "Livret A", "livret_a"), account("camille:ldds", "LDDS", "ldds"), account("sam:lep", "LEP", "lep")],
    entries: [
      entry("camille:livret-a", "2026-10-03", 20654.8, 250),
      // Un seul relevé chacun, en janvier, sans versement : passés depuis à chaque point.
      entry("camille:ldds", "2026-01-03", 6553.6),
      entry("sam:lep", "2026-01-03", 10300),
    ],
    allPositions: [], portfolios: {}, properties: [], propertyUpdates: [], operations: [], dividendsReceived: [],
    envelopeSummaries: [{
      account_id: "sam:lep", envelope_type: "lep", label: "LEP", plafond: 10000, basis: "balance", basis_amount: 10300, remaining: 0, pct: 100, near_limit: true,
    }],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 37000 }, ultimateTarget: null,
    plans: [], dueOccurrences: [], households: [],
    reload: vi.fn().mockResolvedValue({}),
  };
});

const renderPage = () => render(<MemoryRouter><ToastProvider><FaireLePointPage /></ToastProvider></MemoryRouter>);
const writes = () => invokeMock.mock.calls.filter(([c]) => c === "apply_operation").map(([, a]) => a);
const toQuiet = () => {
  fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
  while (!screen.queryByRole("heading", { name: "Sans mouvement" })) fireEvent.click(screen.getByRole("button", { name: "Passer" }));
};

describe("S3 — « Sans mouvement »", () => {
  it("l'intro les montre en une ligne, à la fin ; l'étape montre chaque solde", () => {
    renderPage();
    const items = screen.getAllByRole("button", { name: /au |Sans mouvement/ }).map((b) => b.textContent);
    expect(items[items.length - 1]).toMatch(/Sans mouvement.*LDDS · LEP/);
    // Trois relevés, en deux étapes.
    expect(screen.getByRole("heading", { name: "3 relevés à faire" })).toBeInTheDocument();
    expect(screen.getByLabelText("Camille 2, Sam 1")).toBeInTheDocument();
    toQuiet();
    const list = screen.getByRole("list", { name: "Comptes sans mouvement" });
    expect(within(list).getByRole("button", { name: /LDDS/ })).toHaveTextContent(/6 553,60/);
    expect(within(list).getByRole("button", { name: /LEP/ })).toHaveTextContent(/10 300,00/);
  });

  it("« Rien n'a bougé » : chaque compte relevé à son solde, une requête par personne", async () => {
    renderPage();
    toQuiet();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Rien n'a bougé" })));
    expect(writes()).toEqual([
      { profileId: "camille", ops: [{ kind: "releve", account_id: "ldds", date: "2026-11-25", balance: 6553.6, contribution: 0, deductible: false }] },
      { profileId: "sam", ops: [{ kind: "releve", account_id: "lep", date: "2026-11-25", balance: 10300, contribution: 0, deductible: false }] },
    ]);
    // « Annuler » défait chaque relevé, chez chacun.
    invokeMock.mockClear();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Annuler" })));
    expect(invokeMock.mock.calls).toEqual([
      ["delete_operation", { profileId: "camille", operationId: "camille-op0" }],
      ["delete_operation", { profileId: "sam", operationId: "sam-op0" }],
    ]);
  });

  it("toucher une ligne la corrige : son solde, l'écart en versement ; le bouton redevient « Enregistrer »", async () => {
    renderPage();
    toQuiet();
    fireEvent.click(screen.getByRole("button", { name: /LEP/ }));
    fireEvent.change(screen.getByLabelText(/Solde au 25 nov/), { target: { value: "10 500" } });
    expect(screen.queryByRole("button", { name: "Rien n'a bougé" })).toBeNull();
    // Le LEP est plein : un versement le ferait dépasser, averti comme ailleurs.
    expect(screen.getByText(/Solde au-delà du plafond de/)).toHaveTextContent(/10\s000.*de 500/);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Enregistrer" })));
    expect(writes()[1]).toEqual({
      profileId: "sam", ops: [{ kind: "releve", account_id: "lep", date: "2026-11-25", balance: 10500, contribution: 200, deductible: false }],
    });
  });
});
