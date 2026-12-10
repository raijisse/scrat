import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Project } from "../../types";

const reload = vi.fn();
const account = { id: "a1", label: "Livret A", initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "livret_a" } as unknown as Account;
const BLANK = {
  accounts: [] as Account[], entries: [], allPositions: [], properties: [], projects: [] as Project[], ultimateTarget: null as unknown,
  profiles: [{ id: "alice", name: "Alice", color: "#fff" }], profilesLoaded: true,
  currentProfile: "alice", loadedProfile: "alice" as string | null, isCumul: false, reload,
  createProfile: vi.fn(),
};
let data = { ...BLANK };
vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(true) }));

import { OnboardingGate } from "../OnboardingGate";

const renderGate = () => render(<MemoryRouter><OnboardingGate /></MemoryRouter>);

beforeEach(() => { localStorage.clear(); data = { ...BLANK }; });

describe("OnboardingGate", () => {
  it("renders the wizard for a blank profile without the done flag", () => {
    renderGate();
    expect(screen.getByText(/Bienvenue dans Scrat/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Comment t'appelles-tu/i)).toBeNull(); // le profil existe déjà
  });

  it("installation neuve (aucun profil) : le wizard demande le prénom", () => {
    data = { ...BLANK, profiles: [], currentProfile: "", loadedProfile: null };
    renderGate();
    expect(screen.getByLabelText(/Comment t'appelles-tu/i)).toBeInTheDocument();
  });

  it("does not render the wizard once the done flag is set", () => {
    localStorage.setItem("scrat-onboarding-done.alice", "true");
    renderGate();
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
  });

  it("does not render the wizard when the profile already holds data", () => {
    data = { ...BLANK, accounts: [account] };
    renderGate();
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
    data = { ...BLANK, projects: [{ id: "objectif-patrimoine" } as Project] };
    renderGate();
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
  });

  it("l'objectif long terme ne compte plus : seuls les projets disent qu'un profil n'est pas vierge", () => {
    data = { ...BLANK, ultimateTarget: { amount: 100, target_date: null } };
    renderGate();
    expect(screen.getByText(/Bienvenue dans Scrat/i)).toBeInTheDocument();
  });

  it("no flash before the profile's data is loaded (empty state ≠ blank profile)", () => {
    data = { ...BLANK, loadedProfile: null };
    renderGate();
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
    data = { ...BLANK, profilesLoaded: false, profiles: [], currentProfile: "", loadedProfile: null };
    renderGate();
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
  });

  it("not in the cumulated (read-only) view", () => {
    data = { ...BLANK, isCumul: true };
    renderGate();
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
  });
});
