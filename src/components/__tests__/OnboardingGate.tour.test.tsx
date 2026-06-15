import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account } from "../../types";
import { TourProvider } from "../tour/TourProvider";
import { TourPanel } from "../tour/TourPanel";

const reload = vi.fn();
const demo: Account[] = ["livret-a", "per", "pee", "pea"].map(
  (id) => ({ id, label: id, initial_balance: 0, target: 0, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account),
);
const data = {
  accounts: demo, entries: [], allPositions: [], ultimateTarget: null,
  profiles: [{ id: "regis", name: "Régis", color: "#fff" }], currentProfile: "regis", reload,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
// Replace the real wizard with a stub that just exposes its onDone.
vi.mock("../OnboardingWizard", () => ({
  OnboardingWizard: ({ onDone }: { onDone: () => void }) => <button onClick={onDone}>finish-wizard</button>,
}));

import { OnboardingGate } from "../OnboardingGate";

const renderGate = () =>
  render(<MemoryRouter><TourProvider><OnboardingGate /><TourPanel /></TourProvider></MemoryRouter>);

beforeEach(() => localStorage.clear());

describe("OnboardingGate → tour hand-off", () => {
  it("starts the tour when the wizard finishes and the tour flag is absent", () => {
    renderGate();
    fireEvent.click(screen.getByText("finish-wizard"));
    expect(screen.getByText("Ta vue d'ensemble")).toBeInTheDocument(); // tour panel, step 1
  });

  it("does NOT start the tour if it was already seen", () => {
    localStorage.setItem("scrat-tour-done.regis", "true");
    renderGate();
    fireEvent.click(screen.getByText("finish-wizard"));
    expect(screen.queryByText("Ta vue d'ensemble")).toBeNull();
  });
});
