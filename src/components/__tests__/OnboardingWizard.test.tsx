import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
const demoAccounts: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: id === "pea" ? "pea" : "livret_a" } as unknown as Account),
);
let appData = { accounts: demoAccounts, profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload };
vi.mock("../../AppDataContext", () => ({ useAppData: () => appData }));

import { OnboardingWizard } from "../OnboardingWizard";
import { TourProvider } from "../tour/TourProvider";
import { TourPanel } from "../tour/TourPanel";

function renderWizard(onDone = vi.fn()) {
  return render(<MemoryRouter><OnboardingWizard onDone={onDone} /></MemoryRouter>);
}

function renderWizardWithTour(onDone = vi.fn()) {
  return render(
    <MemoryRouter><TourProvider><OnboardingWizard onDone={onDone} /><TourPanel /></TourProvider></MemoryRouter>,
  );
}

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); reload.mockReset(); localStorage.clear(); });

describe("OnboardingWizard", () => {
  it("starts on the welcome step and advances to accounts", () => {
    renderWizard();
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText(/Comment démarrer/i)).toBeInTheDocument();
  });

  it("lance la visite guidée depuis l'accueil et ne montre le choix qu'après le tour", () => {
    renderWizardWithTour();
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    // La CTA d'accueil démarre le tour (et masque le wizard) — pas le choix tout de suite.
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument();   // tour, étape 1
    expect(screen.queryByText(/Repartir de zéro/i)).toBeNull();          // choix différé
    expect(screen.queryByText(/Bienvenue/i)).toBeNull();                 // wizard masqué pendant le tour
    // Fin du tour (Échap) → le wizard réapparaît à l'étape du choix.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByText(/Repartir de zéro/i)).toBeInTheDocument();
  });

  it("ne relance pas la visite guidée si elle a déjà été vue (globalement, tous profils confondus)", () => {
    localStorage.setItem("scrat-tour-done", "true");
    renderWizardWithTour();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    // Pas de tour : on passe directement à l'étape du choix des comptes.
    expect(screen.queryByText("Ta vue d'ensemble")).toBeNull();
    expect(screen.getByText(/Comment démarrer/i)).toBeInTheDocument();
  });

  it("shows a step indicator and a Précédent button that goes back", () => {
    renderWizard();
    // welcome = step 1/4, no Précédent
    expect(screen.getByText("1 / 4")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Précédent/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText("2 / 4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Précédent/i }));
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    expect(screen.getByText("1 / 4")).toBeInTheDocument();
  });

  it("'Repartir de zéro' deletes the 4 demo accounts", async () => {
    renderWizard();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Repartir de zéro/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_account", { accountId: "pea" }));
    expect(invokeMock).toHaveBeenCalledWith("delete_account", { accountId: "livret-a" });
    expect(invokeMock.mock.calls.filter((c) => c[0] === "delete_account")).toHaveLength(4);
  });

  it("skipping through foyer and objective calls onDone", async () => {
    const onDone = vi.fn();
    renderWizard(onDone);
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Partir des exemples/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));      // accounts → foyer
    fireEvent.click(screen.getByRole("button", { name: /Passer/i }));          // foyer → objective
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));        // objective → done
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("setting an objective invokes set_ultimate_target then onDone", async () => {
    const onDone = vi.fn();
    renderWizard(onDone);
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Partir des exemples/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));
    fireEvent.click(screen.getByRole("button", { name: /Passer/i }));          // skip foyer
    fireEvent.change(screen.getByLabelText(/Montant/i), { target: { value: "500000" } });
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_ultimate_target", expect.objectContaining({ amount: 500000 })));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});
