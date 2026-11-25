import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AnnualObjectives } from "../AnnualObjectives";
import { annualObjectives } from "../../utils/objectives";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const accounts = [
  { id: "pea", label: "PEA", initial_balance: 0, target: 23000, color: "", target_history: {}, envelope_type: "pea" },
  { id: "livret-a", label: "Livret A", initial_balance: 0, target: 22250, color: "", target_history: {}, envelope_type: "livret_a" },
] as Account[];
const history = {
  pea: [{ date: "2025-12-31", total: 18000 }, { date: "2026-11-10", total: 21000 }],
  "livret-a": [{ date: "2025-06-01", total: 20000 }, { date: "2026-11-10", total: 21000 }],
};
const summary = (accs = accounts) => annualObjectives({ accounts: accs, entries: [], account_history: history }, 2026);
const canWrite = { canWrite: true, reason: null } as const;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
});

describe("AnnualObjectives", () => {
  it("une ligne par compte : objectif, et une seule progression « +X sur Y (Z %) »", () => {
    render(<AnnualObjectives summary={summary()} year={2026} currency="EUR" onChanged={vi.fn()} write={canWrite} />);
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.getByText("Livret A")).toBeInTheDocument();
    // PEA : 18 000 → 21 000 sur 23 000 → +3 000 sur 5 000 prévus = 60 %
    expect(screen.getByRole("progressbar", { name: "Objectif 2026 : PEA" })).toHaveAttribute("aria-valuenow", "60");
    expect(screen.getAllByText("60 %").length).toBeGreaterThan(0);
  });

  it("modifie un objectif via set_account_target (Entrée valide) puis rafraîchit", async () => {
    const onChanged = vi.fn();
    render(<AnnualObjectives summary={summary()} year={2026} currency="EUR" onChanged={onChanged} write={canWrite} />);
    fireEvent.click(screen.getByLabelText("Modifier l'objectif PEA"));
    const input = screen.getByLabelText("Objectif PEA");
    fireEvent.change(input, { target: { value: "25 000" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_account_target", { accountId: "pea", target: 25000 }));
    expect(onChanged).toHaveBeenCalled();
  });

  it("ignore une saisie illisible", () => {
    render(<AnnualObjectives summary={summary()} year={2026} currency="EUR" onChanged={vi.fn()} write={canWrite} />);
    fireEvent.click(screen.getByLabelText("Modifier l'objectif PEA"));
    fireEvent.change(screen.getByLabelText("Objectif PEA"), { target: { value: "" } });
    fireEvent.click(screen.getByText("OK"));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("supprimer = remettre l'objectif à 0 ; pas de bouton sans objectif", async () => {
    const onChanged = vi.fn();
    const accs = [accounts[0], { ...accounts[1], target: 0 }] as Account[];
    render(<AnnualObjectives summary={summary(accs)} year={2026} currency="EUR" onChanged={onChanged} write={canWrite} />);
    expect(screen.queryByLabelText("Supprimer l'objectif Livret A")).toBeNull();
    fireEvent.click(screen.getByLabelText("Supprimer l'objectif PEA"));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_account_target", { accountId: "pea", target: 0 }));
    expect(onChanged).toHaveBeenCalled();
  });

  it("foyer : l'objectif s'écrit chez le titulaire du compte, sans quitter le foyer", async () => {
    const onChanged = vi.fn();
    const foyerAccounts = accounts.map((a) => ({ ...a, id: `sam:${a.id}` })) as Account[];
    const s = annualObjectives({ accounts: foyerAccounts, entries: [], account_history: { "sam:pea": history.pea } }, 2026);
    const view = (reason: "foyer" | "offline") => (
      <AnnualObjectives
        summary={s}
        year={2026}
        currency="EUR"
        onChanged={onChanged}
        write={{ canWrite: false, reason }}
        owner={() => ({ name: "Sam", first: false })}
      />
    );
    const { rerender } = render(view("foyer"));
    fireEvent.click(screen.getByLabelText("Modifier l'objectif PEA"));
    const input = screen.getByLabelText("Objectif PEA");
    fireEvent.change(input, { target: { value: "30 000" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_target", { profileId: "sam", accountId: "pea", target: 30000 }),
    );
    expect(onChanged).toHaveBeenCalled();
    // Hors ligne, même en foyer : rien à modifier.
    rerender(view("offline"));
    expect(screen.queryByLabelText("Modifier l'objectif PEA")).toBeNull();
  });
});
