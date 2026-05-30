import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { TotalCard } from "../TotalCard";
import type { Account, Projection } from "../../types";

// initial_balance = 1000, target = 2000, current = 1500
// annualGap (buggy) = target - startOfYear = 2000 - 1000 = 1000
// annualRemaining (correct) = max(target - current, 0) = max(2000 - 1500, 0) = 500

const account: Account = {
  id: "a1",
  label: "Test",
  color: "00ff9f",
  target: 2000,
  initial_balance: 1000,
  target_history: {},
  category: "safe",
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
  it("shows annualRemaining (target - current = 500) not annualGap (target - startOfYear = 1000)", () => {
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

    // The correct remaining is 500 — must appear
    expect(text).toContain("500");

    // The buggy value is 1 000 (French number formatting uses a thin space)
    // Strip all whitespace/non-breaking spaces and digits to check the numeric value
    const digitsOnly = text.replace(/\D/g, "");
    // "500" → "500 €" → digits "500"
    // "1 000" → digits "1000"
    expect(digitsOnly).toBe("500");
  });
});
