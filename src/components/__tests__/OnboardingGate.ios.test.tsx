import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";

const demo: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account),
);
const data = {
  accounts: demo, entries: [], allPositions: [], ultimateTarget: null,
  profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload: vi.fn(),
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(true) }));
// iOS : pas d'onboarding local.
vi.mock("../../platform", () => ({ isTauri: true, isIOS: true, detectIOS: () => true }));

import { OnboardingGate } from "../OnboardingGate";

beforeEach(() => localStorage.clear());

describe("OnboardingGate sur iOS", () => {
  it("ne montre ni démo ni SyncPrompt (données du Mac)", () => {
    render(<MemoryRouter><OnboardingGate /></MemoryRouter>);
    expect(screen.queryByText(/Bienvenue dans Scrat/i)).toBeNull();
    expect(screen.queryByText(/Synchronise tes données/i)).toBeNull();
  });
});
