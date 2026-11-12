import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../utils/money", () => ({ useMoney: () => (n: number) => `${n}€` }));

import { NewYearBanner } from "../NewYearBanner";

const accounts: Account[] = [
  { id: "livret-a", label: "Livret A", initial_balance: 0, target: 5000, color: "#fff", target_history: {}, envelope_type: "other" } as unknown as Account,
];

beforeEach(() => { invokeMock.mockReset(); });

describe("NewYearBanner", () => {
  it("has a 'Plus tard' skip button that dismisses without submitting targets", () => {
    const onComplete = vi.fn();
    render(<NewYearBanner accounts={accounts} previousYear={2025} currency="EUR" onComplete={onComplete} />);
    fireEvent.click(screen.getByRole("button", { name: /Plus tard/i }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("VALIDER calls set_yearly_targets then onComplete on success", async () => {
    invokeMock.mockResolvedValue(true);
    const onComplete = vi.fn();
    render(<NewYearBanner accounts={accounts} previousYear={2025} currency="EUR" onComplete={onComplete} />);
    fireEvent.click(screen.getByRole("button", { name: /VALIDER/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith(
      "set_yearly_targets",
      expect.objectContaining({ archiveYear: 2025 }),
    ));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
  });

  it("a failed submission resets the submitting state, shows an error, and does not call onComplete", async () => {
    invokeMock.mockRejectedValue(new Error("boom"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onComplete = vi.fn();
    render(<NewYearBanner accounts={accounts} previousYear={2025} currency="EUR" onComplete={onComplete} />);
    fireEvent.click(screen.getByRole("button", { name: /VALIDER/i }));
    // Doesn't stick on "..." forever — the button text comes back.
    await waitFor(() => expect(screen.getByRole("button", { name: /VALIDER/i })).not.toBeDisabled());
    expect(screen.getByText(/Échec/i)).toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith("[scrat] set_yearly_targets failed", expect.any(Error));
    errorSpy.mockRestore();
  });

  it("parle un français accentué, pré-rempli avec l'objectif précédent (ux-d18)", () => {
    render(<NewYearBanner accounts={accounts} previousYear={2025} currency="EUR" onComplete={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Objectifs 2026" })).toBeInTheDocument();
    expect(screen.getByText(/Les objectifs 2025 sont archivés\. Définis ceux de 2026/)).toBeInTheDocument();
    expect(screen.getByLabelText("Objectif 2026 : Livret A")).toHaveValue("5 000");
  });
});
