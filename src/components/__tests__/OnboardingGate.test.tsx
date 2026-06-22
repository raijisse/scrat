import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";

const reload = vi.fn();
const demo: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account),
);
let data = {
  accounts: demo, entries: [], allPositions: [], ultimateTarget: null,
  profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(true) }));

import { OnboardingGate } from "../OnboardingGate";
import { setPeer } from "../../utils/peer";

beforeEach(() => { localStorage.clear(); });

describe("OnboardingGate", () => {
  it("renders the wizard for an untouched-demo profile without the done flag", () => {
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.getByText(/Bienvenue dans Scrat/i)).toBeInTheDocument();
  });
  it("does not render the wizard once the done flag is set", () => {
    localStorage.setItem("scrat-onboarding-done.regis", "true");
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
  });
  it("does not render the wizard when data is not untouched-demo", () => {
    data = { ...data, ultimateTarget: { amount: 100, target_date: null } } as unknown as typeof data;
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
    data = { ...data, ultimateTarget: null } as unknown as typeof data; // restore
  });
  it("montre le prompt de synchronisation (pas la démo) si un pair est configuré", () => {
    // Appareil destiné à la sync : on n'onboarde pas avec la démo (cf. archi invariant #2).
    setPeer({ url: "https://mac.tail.ts.net", token: "t" });
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
    expect(screen.getByText(/Synchronise tes données/i)).toBeInTheDocument();
  });
});
