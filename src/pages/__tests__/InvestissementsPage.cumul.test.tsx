import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { setExtraProfiles } from "../../utils/cumulStore";

const acc = (id: string, label: string) => ({
  id, label, initial_balance: 0, target: 0, color: "#000", target_history: {},
  category: "market", envelope_type: "pea" as const,
});
const per = (id: string, bal: number) => ({
  account_id: id, current_balance: bal, target: 0, progress_pct: 0,
  monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true,
});

const data = {
  profiles: [{ id: "regis", name: "Régis" }, { id: "anna", name: "Anna" }],
  currentProfile: "regis",
  isCumul: true,
  accounts: [acc("regis:pea", "PEA Régis"), acc("anna:pea", "PEA Anna")],
  projection: { total_current: 3000, total_target: 0, per_account: [per("regis:pea", 1000), per("anna:pea", 2000)], estimated_target_date: null },
  snapshots: [],
  accountHistory: {},
  dividendsReceived: [],
  currency: "EUR",
  reload: vi.fn(),
};

vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));

import { InvestissementsPage } from "../InvestissementsPage";

describe("InvestissementsPage en cumul", () => {
  beforeAll(() => setExtraProfiles(["anna"]));
  afterAll(() => setExtraProfiles([]));

  function renderPage() {
    return render(
      <MemoryRouter initialEntries={["/investissements"]}>
        <Routes>
          <Route path="/investissements" element={<InvestissementsPage />} />
          <Route path="/comptes/:id" element={<p>FICHE</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("agrège en une ligne PEA (2 comptes), sans navigation, ajout désactivé", () => {
    renderPage();
    expect(screen.getAllByText("PEA")).toHaveLength(1);
    expect(screen.getByText(/2 comptes/)).toBeInTheDocument();
    expect(screen.queryByText("PEA Régis")).toBeNull();
    fireEvent.click(screen.getByText("PEA"));
    expect(screen.queryByText("FICHE")).toBeNull();
    expect(screen.getByRole("button", { name: "+ Nouveau compte" })).toBeDisabled();
  });
});
