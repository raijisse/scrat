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
  it("deletes the long-term objective via the ✕ (clear_ultimate_target + onTargetSet)", async () => {
    const onTargetSet = vi.fn();
    renderCard(onTargetSet);
    fireEvent.click(screen.getByLabelText(/Supprimer l'objectif long terme/i));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("clear_ultimate_target"));
    await waitFor(() => expect(onTargetSet).toHaveBeenCalled());
  });
});
