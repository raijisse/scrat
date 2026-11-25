import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Rebalance } from "../../../types";

const invokeMock = vi.fn().mockResolvedValue(true);
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
let canWrite = true;
vi.mock("../../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../../ScopeContext")>()),
  useWriteProfile: () => ({ canWrite, profileId: canWrite ? "camille" : null, reason: canWrite ? null : "foyer", blocked: false, chooseLabel: "Choisir le profil", chooseProfile: vi.fn() }),
}));
import { AllocationTarget } from "../AllocationTarget";

beforeEach(() => {
  invokeMock.mockClear();
  canWrite = true;
});

const rebalance: Rebalance = {
  base: 87_000,
  rows: [
    { asset_class: "stocks", amount: 29_000, pct: 33.3, target_pct: 50, gap: -14_500, sale_tax: 0 },
    { asset_class: "money_market", amount: 42_000, pct: 48.3, target_pct: 30, gap: 15_900, sale_tax: 1_240 },
    { asset_class: "funds_euro", amount: 16_000, pct: 18.4, target_pct: 20, gap: -1_400, sale_tax: 0 },
    { asset_class: "cash", amount: 75, pct: 0.09, target_pct: 0, gap: 75, sale_tax: 0 },
  ],
  sale_tax: 1_240,
};
const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]+/g, " ").trim();

describe("allocation cible (lot D, P5)", () => {
  it("« Actions 33 % · cible 50 % · −14 500 € », et l'impôt d'un rééquilibrage", () => {
    render(<AllocationTarget rebalance={rebalance} slices={[]} currency="EUR" onChanged={vi.fn()} />);
    const rows = screen.getAllByRole("listitem").map((li) => flat(li.textContent));
    expect(rows).toEqual(["Actions33 % · cible 50 %-14 500€", "Monétaire48 % · cible 30 %+15 900€", "Fonds euros18 % · cible 20 %-1 400€"].map(flat));
    expect(flat(screen.getByText(/Impôt d'un rééquilibrage/).textContent)).toBe("Impôt d'un rééquilibrage : 1 240€");
  });

  it("une première cible part de la répartition actuelle ; l'enregistrer demande 100 %", async () => {
    const onChanged = vi.fn();
    render(
      <AllocationTarget
        rebalance={null}
        slices={[
          { asset_class: "real_estate", amount: 100_000, pct: 50 },
          { asset_class: "stocks", amount: 60_000, pct: 30 },
          { asset_class: "money_market", amount: 40_000, pct: 20 },
        ]}
        currency="EUR"
        onChanged={onChanged}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Définir une cible" }));
    expect(screen.getByLabelText("Part visée : Actions")).toHaveValue("60");
    expect(screen.getByLabelText("Part visée : Monétaire")).toHaveValue("40");
    expect(screen.queryByLabelText("Part visée : Immobilier")).toBeNull();
    fireEvent.change(screen.getByLabelText("Part visée : Actions"), { target: { value: "70" } });
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Part visée : Monétaire"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_allocation_targets", {
        targets: [{ asset_class: "stocks", pct: 70 }, { asset_class: "money_market", pct: 30 }],
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("sans écriture possible (foyer, lien) : on lit l'écart, on ne le règle pas", () => {
    canWrite = false;
    render(<AllocationTarget rebalance={rebalance} slices={[]} currency="EUR" onChanged={vi.fn()} isFoyer />);
    expect(screen.queryByRole("button", { name: "Modifier la cible" })).toBeNull();
    const { container } = render(<AllocationTarget rebalance={null} slices={[]} currency="EUR" onChanged={vi.fn()} isFoyer />);
    expect(container.textContent).toBe("");
  });
});
