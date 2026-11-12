import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { UltimateTargetCard } from "../UltimateTargetCard";
import type { NetWorth, UltimateTarget } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const ultimateTarget: UltimateTarget = { amount: 500000, target_date: null };
const netWorth = { total: 100000, total_savings: 100000, total_equity: 0, properties: [] } as unknown as NetWorth;

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

function renderCard(onTargetSet = vi.fn()) {
  return render(
    <UltimateTargetCard
      ultimateTarget={ultimateTarget}
      netWorth={netWorth}
      projection={null}
      properties={[]}
      propertyUpdates={[]}
      onTargetSet={onTargetSet}
      currency="EUR"
      interestEnabled={false}
      interestRate={0.03}
    />
  );
}

describe("UltimateTargetCard", () => {
  it("the ✕ asks for an inline confirmation before clear_ultimate_target + onTargetSet", async () => {
    const onTargetSet = vi.fn();
    renderCard(onTargetSet);
    fireEvent.click(screen.getByLabelText(/Supprimer l'objectif long terme/i));
    // Rien n'est supprimé au premier geste.
    expect(invokeMock).not.toHaveBeenCalled();
    const group = screen.getByRole("group", { name: /Confirmer la suppression/ });
    expect(group.textContent?.replace(/\s/g, "")).toMatch(/Supprimerl'objectifde500000€\?/);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("clear_ultimate_target"));
    await waitFor(() => expect(onTargetSet).toHaveBeenCalled());
  });

  it("« Annuler » keeps the long-term objective", () => {
    renderCard();
    fireEvent.click(screen.getByLabelText(/Supprimer l'objectif long terme/i));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Supprimer" })).toBeNull();
  });
});

describe("UltimateTargetCard — une phrase, des jalons honnêtes (calc09)", () => {
  const projection = {
    per_account: [{ account_id: "a", current_balance: 0, target: 0, monthly_avg_contribution: 2000, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }],
    total_current: 0, total_target: 0, estimated_target_date: null,
  };
  const card = (target: UltimateTarget) => render(
    <UltimateTargetCard
      ultimateTarget={target}
      netWorth={netWorth}
      projection={projection}
      properties={[]}
      propertyUpdates={[]}
      onTargetSet={vi.fn()}
      currency="EUR"
      interestEnabled={false}
      interestRate={0.03}
      title="Objectif long terme"
    />,
  );

  it("dit quand l'objectif sera atteint et marque le dernier jalon « objectif atteint »", () => {
    card({ amount: 130000, target_date: null });
    expect(screen.getByText(/^Atteint vers .+ au rythme actuel\.$/)).toBeInTheDocument();
    expect(screen.getByText(/objectif atteint/)).toBeInTheDocument();
  });

  it("objectif déjà atteint : le dit", () => {
    card({ amount: 50000, target_date: null });
    expect(screen.getByText("Objectif atteint.")).toBeInTheDocument();
  });

  it("sans objectif : « Définir », accentué (ux-d18)", () => {
    render(
      <UltimateTargetCard ultimateTarget={null} netWorth={netWorth} projection={null} properties={[]} propertyUpdates={[]}
        onTargetSet={vi.fn()} currency="EUR" interestEnabled={false} interestRate={0.03} />,
    );
    expect(screen.getByRole("button", { name: /Définir un objectif long terme/ })).toBeInTheDocument();
  });
});
