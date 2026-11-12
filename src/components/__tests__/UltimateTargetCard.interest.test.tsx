import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { UltimateTargetCard } from "../UltimateTargetCard";
import type { Projection, NetWorth } from "../../types";

const invokeMock = vi.fn().mockResolvedValue(true);
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../utils/money", () => ({ useMoney: () => (n: number) => `${Math.round(n)}` }));

const projection: Projection = {
  per_account: [{
    account_id: "pea", current_balance: 10000, target: 20000,
    monthly_avg_contribution: 1000, monthly_avg_gain: 0,
    estimated_target_date: null, on_track: false, pace_months: [],
  }],
  total_current: 10000, total_target: 20000, estimated_target_date: null,
};
const netWorth: NetWorth = {
  total_savings: 10000, total_equity: 0, total: 10000, latent_exit_tax: 0, properties: [],
};

beforeEach(() => invokeMock.mockClear());

describe("UltimateTargetCard — intérêts composés", () => {
  it("cocher le toggle persiste set_projection_interest", async () => {
    render(
      <UltimateTargetCard
        ultimateTarget={{ amount: 1_000_000, target_date: null }}
        netWorth={netWorth}
        projection={projection}
        properties={[]}
        propertyUpdates={[]}
        onTargetSet={() => {}}
        currency="EUR"
        interestEnabled={false}
        interestRate={0.03}
      />,
    );
    fireEvent.click(screen.getByRole("switch", { name: "Intérêts composés" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "set_projection_interest",
        expect.objectContaining({ enabled: true }),
      ),
    );
  });

  it("re-synchronise le toggle/slider quand les props changent après le montage (ex: changement de profil)", () => {
    const { rerender } = render(
      <UltimateTargetCard
        ultimateTarget={{ amount: 1_000_000, target_date: null }}
        netWorth={netWorth}
        projection={projection}
        properties={[]}
        propertyUpdates={[]}
        onTargetSet={() => {}}
        currency="EUR"
        interestEnabled={false}
        interestRate={0.03}
      />,
    );

    // État initial : toggle décoché, donc le slider n'est pas affiché.
    expect(screen.getByRole("switch", { name: "Intérêts composés" })).not.toBeChecked();
    expect(screen.queryByRole("slider")).toBeNull();

    // Le profil change → AppDataContext recharge de nouvelles valeurs, mais la
    // carte reste montée (elle est rendue en permanence sur Dashboard/Objectifs).
    rerender(
      <UltimateTargetCard
        ultimateTarget={{ amount: 1_000_000, target_date: null }}
        netWorth={netWorth}
        projection={projection}
        properties={[]}
        propertyUpdates={[]}
        onTargetSet={() => {}}
        currency="EUR"
        interestEnabled={true}
        interestRate={0.05}
      />,
    );

    expect(screen.getByRole("switch", { name: "Intérêts composés" })).toBeChecked();
    expect(screen.getByRole("slider")).toHaveValue("5");
  });

  it("persistInterest recharge les données applicatives (onTargetSet) après l'écriture", async () => {
    const onTargetSet = vi.fn();
    render(
      <UltimateTargetCard
        ultimateTarget={{ amount: 1_000_000, target_date: null }}
        netWorth={netWorth}
        projection={projection}
        properties={[]}
        propertyUpdates={[]}
        onTargetSet={onTargetSet}
        currency="EUR"
        interestEnabled={false}
        interestRate={0.03}
      />,
    );

    fireEvent.click(screen.getByRole("switch", { name: "Intérêts composés" }));

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "set_projection_interest",
        expect.objectContaining({ enabled: true }),
      ),
    );
    await waitFor(() => expect(onTargetSet).toHaveBeenCalled());
  });

  it("avec des livrets, le taux choisi ne vaut que pour les placements", () => {
    render(
      <UltimateTargetCard
        ultimateTarget={{ amount: 1_000_000, target_date: null }}
        netWorth={netWorth}
        projection={projection}
        properties={[]}
        propertyUpdates={[]}
        livrets={[{ balance: 5000, monthly: 0, rate: 0.017, ceiling: 22950 }]}
        onTargetSet={() => {}}
        currency="EUR"
        interestEnabled
        interestRate={0.05}
      />,
    );
    expect(screen.getByRole("slider", { name: /placements/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Intérêts composés : définition" })).toHaveAttribute("title", "Placements au taux choisi, livrets à leur taux, hors immobilier.");
  });
});
