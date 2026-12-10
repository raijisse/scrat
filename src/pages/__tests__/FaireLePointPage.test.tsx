import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let offline = false;
let mockData: Record<string, unknown>;
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({ scope: { kind: "profile", id: "eva" }, isFoyer: false, members: [{ id: "eva", name: "Eva", color: "" }], summaries: {} }),
  useWriteProfile: () => ({ canWrite: !offline, profileId: "eva", reason: offline ? "offline" : null, chooseLabel: "", chooseProfile: () => {} }),
}));
import { FaireLePointPage } from "../FaireLePointPage";
import { ApiError } from "../../api-error";
import { stepClock } from "../../components/point/stepGuard";

const reload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 10));
  // Chaque lecture de l'horloge du garde-fou : une seconde plus tard (un humain).
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "apply_operation" ? [{ id: "op-new" }] : true));
  reload.mockReset().mockResolvedValue({});
  offline = false;
  mockData = {
    everLoaded: true,
    profiles: [{ id: "eva", name: "Eva", color: "" }],
    currentProfile: "eva",
    currency: "EUR",
    accounts: [
      { id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} },
      { id: "per", label: "PER", envelope_type: "per", initial_balance: 0, target: 0, color: "", target_history: {} },
      { id: "ldds", label: "LDDS", envelope_type: "ldds", initial_balance: 0, target: 0, color: "", target_history: {} },
    ],
    entries: [
      { id: "1", account_id: "livret", date: "2026-10-03", balance: 1000, contribution: 0 },
      { id: "2", account_id: "per", date: "2026-06-01", balance: 5000, contribution: 0 },
      // À jour ce mois-ci : pas proposé.
      { id: "3", account_id: "ldds", date: "2026-11-02", balance: 300, contribution: 0 },
    ],
    allPositions: [], portfolios: {}, properties: [], propertyUpdates: [], envelopeSummaries: [],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 6300 }, ultimateTarget: null,
    reload,
  };
});

const renderPage = () => render(<MemoryRouter><FaireLePointPage /></MemoryRouter>);

describe("Faire le point", () => {
  it("intro : ne propose que les comptes périmés, même quand un autre est à jour (calc07)", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "2 relevés à faire" })).toBeInTheDocument();
    expect(screen.getByText("Livret A")).toBeInTheDocument();
    expect(screen.getByText("PER")).toBeInTheDocument();
    expect(screen.queryByText("LDDS")).toBeNull();
  });

  it("Entrée valide le solde pré-rempli et saisi : un relevé avec l'écart en versement, en une requête, puis l'étape suivante", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    const input = screen.getByLabelText(/Solde au 12 nov/);
    expect(input).toHaveFocus();
    expect((input as HTMLInputElement).value).toBe("1 000,00");
    fireEvent.change(input, { target: { value: "1300" } });
    expect(screen.getByText(/compté comme versement/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", { profileId: "eva", ops: [{ kind: "releve", account_id: "livret", date: "2026-11-12", balance: 1300, contribution: 300, deductible: false }] }],
    ]);
    expect(await screen.findByRole("heading", { name: "PER" })).toBeInTheDocument();

    // Retour arrière puis revalidation : l'étape remplace son relevé, toujours en une requête.
    fireEvent.click(screen.getByRole("button", { name: "Retour" }));
    await act(async () => {
      fireEvent.submit(screen.getByLabelText(/Solde au 12 nov/).closest("form")!);
    });
    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock.mock.calls[1][1]).toMatchObject({ profileId: "eva", replaces: ["op-new"] });
  });

  it("Enregistrer sans rien toucher écrit ce qui est affiché : même solde, rien de versé ; la fin recharge et montre le récap", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(invokeMock).toHaveBeenLastCalledWith("apply_operation", {
      profileId: "eva", ops: [{ kind: "releve", account_id: "livret", date: "2026-11-12", balance: 1000, contribution: 0, deductible: false }],
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(await screen.findByText(/Fait en/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Terminer" })).toBeInTheDocument();
  });

  it("Passer n'écrit rien ; Retour revient à l'étape précédente", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Passer" }));
    expect(screen.getByRole("heading", { name: "PER" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retour" }));
    expect(screen.getByRole("heading", { name: "Livret A" })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("une écriture refusée garde l'étape et le dit", async () => {
    invokeMock.mockRejectedValue(new Error("500"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(screen.getByText(/Échec de l'enregistrement/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Livret A" })).toBeInTheDocument();
  });

  it("un refus du serveur est dit tel quel, court et daté", async () => {
    invokeMock.mockRejectedValue(new ApiError(400, "Date dans le futur : 13/11/2026"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(screen.getByText("Date dans le futur : 13/11/2026")).toBeInTheDocument();
  });

  it("hors ligne : on ne peut pas commencer", () => {
    offline = true;
    renderPage();
    expect(screen.getByRole("button", { name: /Commencer/ })).toBeDisabled();
    expect(screen.getByText(/Hors ligne/)).toBeInTheDocument();
  });

  it("tout à jour : le dit, et propose de refaire le point", () => {
    (mockData.entries as { date: string }[]).forEach((e) => (e.date = "2026-11-03"));
    renderPage();
    expect(screen.getByRole("heading", { name: "Tout est à jour" })).toBeInTheDocument();
    // Quitter le point ramène d'où l'on vient, pas forcément à l'accueil.
    expect(screen.getByRole("button", { name: "Fermer" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retour à l'accueil" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refaire le point" }));
    expect(screen.getByRole("heading", { name: "3 relevés à faire" })).toBeInTheDocument();
  });
});

describe("Faire le point — le projet épinglé au récap", () => {
  /** Données brutes d'Eva (scopeParts) : son projet Patrimoine épinglé, patrimoine net `total`. */
  const evaRaw = (total: number) => ({
    accounts: mockData.accounts, entries: mockData.entries, projection: null, history: [], properties: [], property_updates: [],
    loans: [], positions: [], plans: [], envelope_summaries: [],
    net_worth: { total, total_savings: total, total_equity: 0, latent_exit_tax: 0, properties: [] },
    projects: [{
      id: "objectif-patrimoine", label: "Objectif patrimoine", kind: "net_worth", amount: 20_000, month: "2030-12", shared: false,
      keeps_value: true, status: "active", done_at: null, modified_at: "2026-11-01T00:00:00Z",
    }],
    project_parts: [], project_reserve: 0, pinned_project: { project_profile_id: null, project_id: "objectif-patrimoine" },
  });

  it("avant (au début du point) → après (relu) du projet épinglé, sans l'objectif long terme", async () => {
    mockData = { ...mockData, scopeParts: [{ profileId: "eva", data: evaRaw(6_000) }], ultimateTarget: { amount: 1, target_date: null } };
    reload.mockImplementation(async () => {
      mockData = { ...mockData, scopeParts: [{ profileId: "eva", data: evaRaw(7_000) }] };
      return {};
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(await screen.findByText(/Fait en/)).toBeInTheDocument();
    const goal = document.querySelector(".pt-goal") as HTMLElement;
    expect(goal.querySelector(".pt-goal-name")?.textContent).toBe("Objectif patrimoine");
    expect(goal.textContent?.replace(/[\s  ]+/g, "")).toContain("objectif2030:30,0%→35,0%");
    expect(document.querySelectorAll(".pt-goal")).toHaveLength(1);
  });

  it("sans projet épinglé : aucune ligne d'objectif, même avec un objectif long terme en base", async () => {
    const raw = { ...evaRaw(6_000), pinned_project: null };
    mockData = { ...mockData, scopeParts: [{ profileId: "eva", data: raw }], ultimateTarget: { amount: 10_000, target_date: null } };
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(await screen.findByText(/Fait en/)).toBeInTheDocument();
    expect(document.querySelector(".pt-goal")).toBeNull();
  });
});
