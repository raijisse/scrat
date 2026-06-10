import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { TotalCard } from "../TotalCard";
import type { Account, Projection } from "../../types";

// initial_balance = 1000, target = 2000, current = 1500
// annualGap (from start-of-year) = target - startOfYear = 2000 - 1000 = 1000
// annualRemaining (target - current) = max(2000 - 1500, 0) = 500
// "à faire" should now show the annual goal from start = 1000, NOT 500

const account: Account = {
  id: "a1",
  label: "Test",
  color: "00ff9f",
  target: 2000,
  initial_balance: 1000,
  target_history: {},
  envelope_type: "other",
};

const projection: Projection = {
  total_current: 1500,
  total_target: 2000,
  estimated_target_date: null,
  per_account: [
    {
      account_id: "a1",
      current_balance: 1500,
      target: 2000,
      monthly_avg_contribution: 0,
      monthly_avg_gain: 0,
      estimated_target_date: null,
      on_track: false,
    },
  ],
};

describe("TotalCard", () => {
  it("shows annualGap (target - startOfYear = 1000) not annualRemaining (target - current = 500)", () => {
    const { container } = render(
      <TotalCard
        projection={projection}
        snapshots={[]}
        currency="EUR"
        accounts={[account]}
        portfolioSnapshots={{}}
        livePortfolioValues={{}}
        positions={[]}
      />,
    );

    const targetEl = container.querySelector(".total-target");
    expect(targetEl).not.toBeNull();

    const text = targetEl?.textContent ?? "";

    // Strip all non-digit characters to get the numeric value
    const digitsOnly = text.replace(/\D/g, "");

    // The correct from-start value is 1000 → digits "1000"
    expect(digitsOnly).toBe("1000");

    // The old wrong value was 500 — must NOT appear
    expect(digitsOnly).not.toBe("500");
  });
});
