import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AccountRowGroup } from "../AccountRowGroup";
import type { Account } from "../../types";

const a = (id: string, bal: number) => ({ id, label: id, color: "fff", envelope_type: "livret_a", initial_balance: bal, target: 1 } as unknown as Account);

describe("AccountRowGroup", () => {
  it("shows the category label and the subtotal (sum of balances)", () => {
    render(
      <MemoryRouter>
        <AccountRowGroup label="Sécurisé"
          rows={[{ account: a("Livret A", 18450), currentBalance: 18450, progressPct: 80, perfPct: 2, ownerName: "R", gainEur: 450, lifetimeVersed: 18000 },
                 { account: a("LDDS", 11550), currentBalance: 11550, progressPct: 96, perfPct: 1, ownerName: "E", gainEur: 150, lifetimeVersed: 11400 }]}
          currency="EUR" mode="progression" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Sécurisé")).toBeInTheDocument();
    expect(screen.getByText(/30\s?000/)).toBeInTheDocument();
  });
});
