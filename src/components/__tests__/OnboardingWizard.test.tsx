import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Profile } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
const createProfile = vi.fn<(name: string, opts?: { switchTo?: boolean }) => Promise<Profile>>();
const account = { id: "a1", label: "Livret A", initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "livret_a" } as unknown as Account;
let appData = {
  accounts: [] as Account[],
  profiles: [{ id: "alice", name: "Alice", color: "#fff" }] as Profile[],
  currentProfile: "alice", reload, createProfile,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => appData }));

import { OnboardingWizard } from "../OnboardingWizard";
import { TourProvider } from "../tour/TourProvider";
import { TourPanel } from "../tour/TourPanel";

function renderWizard(onDone = vi.fn(), needsProfile = false) {
  return render(<MemoryRouter><OnboardingWizard onDone={onDone} needsProfile={needsProfile} /></MemoryRouter>);
}

function renderWizardWithTour(onDone = vi.fn()) {
  return render(
    <MemoryRouter><TourProvider><OnboardingWizard onDone={onDone} /><TourPanel /></TourProvider></MemoryRouter>,
  );
}

beforeEach(() => {
  invokeMock.mockReset(); invokeMock.mockResolvedValue(true); reload.mockReset(); localStorage.clear();
  createProfile.mockReset();
  createProfile.mockImplementation(async (name) => ({ id: name.toLowerCase(), name, color: "#fff" }));
  appData = { ...appData, accounts: [], profiles: [{ id: "alice", name: "Alice", color: "#fff" }], currentProfile: "alice" };
});

describe("OnboardingWizard", () => {
  it("starts on the welcome step and advances to accounts", () => {
    renderWizard();
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByRole("heading", { name: "Tes comptes" })).toBeInTheDocument();
  });

  it("aucun compte d'exemple : la liste part vide, sans choix « exemples »", () => {
    renderWizard();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText(/Aucun compte/i)).toBeInTheDocument();
    expect(screen.queryByText(/exemples/i)).toBeNull();
    expect(screen.queryByText(/Repartir de zéro/i)).toBeNull();
  });

  it("lists the accounts the user has added", () => {
    appData = { ...appData, accounts: [account] };
    renderWizard();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText("Livret A")).toBeInTheDocument();
  });

  it("installation neuve : demande le prénom, crée le profil puis passe aux comptes", async () => {
    appData = { ...appData, profiles: [], currentProfile: "" };
    renderWizard(vi.fn(), true);
    const go = screen.getByRole("button", { name: /C'est parti/i });
    expect(go).toBeDisabled(); // prénom obligatoire
    fireEvent.change(screen.getByLabelText(/Comment t'appelles-tu/i), { target: { value: "  Camille " } });
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    await waitFor(() => expect(createProfile).toHaveBeenCalledWith("Camille"));
    expect(createProfile).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("heading", { name: "Tes comptes" })).toBeInTheDocument();
  });

  it("mode couple : crée aussi le profil du/de la conjoint·e, sans basculer dessus", async () => {
    appData = { ...appData, profiles: [], currentProfile: "" };
    renderWizard(vi.fn(), true);
    fireEvent.change(screen.getByLabelText(/Comment t'appelles-tu/i), { target: { value: "Camille" } });
    fireEvent.click(screen.getByLabelText(/conjoint·e \(un profil chacun\)/i));
    fireEvent.change(screen.getByLabelText(/Prénom du\/de la conjoint·e/i), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    await waitFor(() => expect(createProfile).toHaveBeenCalledWith("Sam", { switchTo: false }));
    expect(createProfile.mock.calls[0]).toEqual(["Camille"]);
  });

  it("affiche l'erreur du serveur si la création échoue", async () => {
    appData = { ...appData, profiles: [], currentProfile: "" };
    createProfile.mockRejectedValueOnce(new Error("Identifiant de profil invalide"));
    renderWizard(vi.fn(), true);
    fireEvent.change(screen.getByLabelText(/Comment t'appelles-tu/i), { target: { value: "Camille" } });
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalide/);
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
  });

  it("lance la visite guidée depuis l'accueil et ne montre les comptes qu'après le tour", () => {
    renderWizardWithTour();
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument();   // tour, étape 1
    expect(screen.queryByText(/Bienvenue/i)).toBeNull();                 // wizard masqué pendant le tour
    // Fin du tour (Échap) → le wizard réapparaît à l'étape des comptes.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("heading", { name: "Tes comptes" })).toBeInTheDocument();
  });

  it("ne relance pas la visite guidée si elle a déjà été vue (globalement, tous profils confondus)", () => {
    localStorage.setItem("scrat-tour-done", "true");
    renderWizardWithTour();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.queryByText("Ta vue d'ensemble")).toBeNull();
    expect(screen.getByRole("heading", { name: "Tes comptes" })).toBeInTheDocument();
  });

  it("shows a step indicator and a Précédent button that goes back", () => {
    renderWizard();
    expect(screen.getByText("1 / 4")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Précédent/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    expect(screen.getByText("2 / 4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Précédent/i }));
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    expect(screen.getByText("1 / 4")).toBeInTheDocument();
  });

  it("skipping through foyer and objective calls onDone", async () => {
    const onDone = vi.fn();
    renderWizard(onDone);
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));      // accounts → foyer
    fireEvent.click(screen.getByRole("button", { name: /Passer/i }));          // foyer → objective
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));        // objective → done
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("setting an objective invokes set_ultimate_target then onDone", async () => {
    const onDone = vi.fn();
    renderWizard(onDone);
    fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));
    fireEvent.click(screen.getByRole("button", { name: /Passer/i }));          // skip foyer
    fireEvent.change(screen.getByLabelText(/Montant/i), { target: { value: "500000" } });
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_ultimate_target", expect.objectContaining({ amount: 500000 })));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});
