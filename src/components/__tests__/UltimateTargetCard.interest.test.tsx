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
    fireEvent.click(screen.getByLabelText(/intérêts composés/i));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "set_projection_interest",
        expect.objectContaining({ enabled: true }),
      ),
    );
  });
});
