import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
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
          currency="EUR" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Sécurisé")).toBeInTheDocument();
    expect(screen.getByText(/30\s?000/)).toBeInTheDocument();
  });

  const linkRows = [{ account: a("Livret A", 100), currentBalance: 100, progressPct: 0, perfPct: null, ownerName: "R", gainEur: 0, lifetimeVersed: 100 }];
  const renderGroup = (linkless?: boolean) => render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<AccountRowGroup label="Sécurisé" rows={linkRows} currency="EUR" linkless={linkless} />} />
        <Route path="/comptes/:id" element={<div>DETAIL</div>} />
      </Routes>
    </MemoryRouter>,
  );

  it("linkless : le libellé n'est pas un bouton et le clic ne navigue pas", () => {
    const { container } = renderGroup(true);
    const name = screen.getByText("Livret A");
    expect(name.tagName).toBe("SPAN");
    expect(name.className).toContain("account-row-name");
    fireEvent.click(name);
    fireEvent.click(container.querySelector(".account-row") as HTMLElement);
    expect(screen.queryByText("DETAIL")).toBeNull();
  });

  it("sans linkless : le libellé navigue vers le détail", () => {
    renderGroup();
    const name = screen.getByText("Livret A");
    expect(name.tagName).toBe("BUTTON");
    fireEvent.click(name);
    expect(screen.getByText("DETAIL")).toBeInTheDocument();
  });
});
