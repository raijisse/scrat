import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";

const data = {
  accounts: [] as Account[], entries: [], allPositions: [], properties: [], ultimateTarget: null,
  profilesLoaded: true, loadedProfile: "alice", isCumul: false, createProfile: vi.fn(),
  profiles: [{ id: "alice", name: "Alice", color: "#fff" }], currentProfile: "alice", reload: vi.fn(),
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
