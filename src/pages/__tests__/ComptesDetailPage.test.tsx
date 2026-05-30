import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Entry } from "../../types";

const deleteEntry = vi.fn();
const entries: Entry[] = [
  { id: "a", account_id: "pea", date: "2026-01-10", contribution: 100, balance: 1000 },
  { id: "b", account_id: "pea", date: "2026-05-30", contribution: 200, balance: 1500 },
  { id: "c", account_id: "livret-a", date: "2026-03-01", contribution: 50, balance: 500 },
];

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    accounts: [{ id: "pea", label: "PEA", initial_balance: 800, target: 2000, color: "#00d4ff", target_history: {}, category: "market" }],
    entries,
    projection: { total_current: 0, total_target: 0, per_account: [{ account_id: "pea", current_balance: 1500, target: 2000, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false }], estimated_target_date: null },
    snapshots: [],
    portfolioSnapshots: {},
    currency: "EUR",
    deleteEntry,
  }),
}));

import { ComptesDetailPage } from "../ComptesDetailPage";

function renderAt(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/comptes/${id}`]}>
      <Routes><Route path="/comptes/:accountId" element={<ComptesDetailPage />} /></Routes>
    </MemoryRouter>
  );
}

describe("ComptesDetailPage", () => {
  beforeEach(() => { deleteEntry.mockClear(); });

  it("lists the account's operations newest-first", () => {
    renderAt("pea");
    const rows = screen.getAllByTestId("op-row");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText(/2026-05-30/)).toBeTruthy();
  });

  it("calls deleteEntry after confirming a row delete", async () => {
    renderAt("pea");
    const rows = screen.getAllByTestId("op-row");
    act(() => { fireEvent.click(within(rows[0]).getByRole("button", { name: /supprimer/i })); });
    await act(async () => { fireEvent.click(within(rows[0]).getByRole("button", { name: /confirmer/i })); });
    expect(deleteEntry).toHaveBeenCalledWith("b");
  });
});
