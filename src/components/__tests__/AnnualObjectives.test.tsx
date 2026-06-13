import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AnnualObjectives } from "../AnnualObjectives";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../platform", () => ({ isTauri: true }));

const accounts = [
  { id: "pea", label: "PEA", initial_balance: 0, target: 23000, color: "#fff", target_history: {}, envelope_type: "pea" },
  { id: "livret-a", label: "Livret A", initial_balance: 0, target: 22250, color: "#fff", target_history: {}, envelope_type: "livret_a" },
] as unknown as Account[];

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(undefined); });

describe("AnnualObjectives", () => {
  it("lists each account with its annual target", () => {
    render(<AnnualObjectives accounts={accounts} currency="EUR" onChanged={vi.fn()} />);
    expect(screen.getByText("PEA")).toBeTruthy();
    expect(screen.getByText("Livret A")).toBeTruthy();
    expect(screen.getByText(/23\s*000/)).toBeTruthy();
  });

  it("edits a target via set_account_target and triggers a refresh", async () => {
    const onChanged = vi.fn();
    render(<AnnualObjectives accounts={accounts} currency="EUR" onChanged={onChanged} />);
    fireEvent.click(screen.getByLabelText("Modifier l'objectif PEA"));
    fireEvent.change(screen.getByLabelText("Objectif PEA"), { target: { value: "25000" } });
    fireEvent.click(screen.getByText("OK"));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_target", { accountId: "pea", target: 25000 }),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("ignores an invalid target (no invoke)", () => {
    render(<AnnualObjectives accounts={accounts} currency="EUR" onChanged={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("Modifier l'objectif PEA"));
    fireEvent.change(screen.getByLabelText("Objectif PEA"), { target: { value: "" } });
    fireEvent.click(screen.getByText("OK"));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("deletes an objective by clearing the target to 0", async () => {
    const onChanged = vi.fn();
    render(<AnnualObjectives accounts={accounts} currency="EUR" onChanged={onChanged} />);
    fireEvent.click(screen.getByLabelText("Supprimer l'objectif PEA"));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_target", { accountId: "pea", target: 0 }),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("hides the delete button when there is no objective (target 0)", () => {
    const noTarget = [{ ...accounts[0], target: 0 }] as unknown as Account[];
    render(<AnnualObjectives accounts={noTarget} currency="EUR" onChanged={vi.fn()} />);
    expect(screen.queryByLabelText("Supprimer l'objectif PEA")).toBeNull();
    expect(screen.getByLabelText("Modifier l'objectif PEA")).toBeTruthy();
  });

  it("renders nothing without accounts", () => {
    const { container } = render(<AnnualObjectives accounts={[]} currency="EUR" onChanged={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });
});
