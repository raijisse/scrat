import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const navigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => navigate };
});

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    accounts: [
      { id: "pea", label: "PEA", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
      { id: "el", label: "Épargne logement", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
    ],
    allPositions: [
      { id: "p1", account_id: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 10, avg_cost: 400, shares_history: [] },
    ],
    properties: [
      { id: "b1", label: "Appartement", purchase_price: 200000, share: 0.5 },
    ],
  }),
}));

import { SearchPalette } from "../SearchPalette";

function renderPalette(open = true, onClose = () => {}) {
  return render(
    <MemoryRouter>
      <SearchPalette open={open} onClose={onClose} />
    </MemoryRouter>,
  );
}

describe("SearchPalette", () => {
  beforeEach(() => { navigate.mockClear(); });

  it("renders nothing when closed", () => {
    const { container } = renderPalette(false);
    expect(container.firstChild).toBeNull();
  });

  it("shows the five pages when the query is empty", () => {
    renderPalette();
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Actions & Fonds")).toBeInTheDocument();
    expect(screen.getByText("Livrets")).toBeInTheDocument();
    expect(screen.getByText("Immobilier")).toBeInTheDocument();
    expect(screen.getByText("Objectifs")).toBeInTheDocument();
  });

  it("filters accounts by label", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "pea" } });
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.queryByText("Appartement")).not.toBeInTheDocument();
  });

  it("matches accent-insensitively", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "epargne" } });
    expect(screen.getByText("Épargne logement")).toBeInTheDocument();
  });

  it("matches positions by ticker", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cw8" } });
    expect(screen.getByText(/CW8\.PA/)).toBeInTheDocument();
  });

  it("shows an empty state when nothing matches", () => {
    renderPalette();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzzz" } });
    expect(screen.getByText(/aucun résultat/i)).toBeInTheDocument();
  });

  it("navigates to the account detail page on Enter and closes", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "pea" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/comptes/pea");
    expect(onClose).toHaveBeenCalled();
  });

  it("moves the selection with ArrowDown before Enter", () => {
    renderPalette();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/investissements");
  });

  it("navigates on result click", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    fireEvent.click(screen.getByText("Actions & Fonds"));
    expect(navigate).toHaveBeenCalledWith("/investissements");
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on backdrop click", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    fireEvent.click(screen.getByTestId("palette-backdrop"));
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps selection in range on ArrowUp at the top", () => {
    renderPalette();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/"); // still first item (Dashboard)
  });

  it("does not crash or navigate on ArrowDown when there are no results", () => {
    const onClose = vi.fn();
    renderPalette(true, onClose);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "zzzz" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows exactly the five pages on empty query", () => {
    renderPalette();
    expect(screen.getAllByRole("option")).toHaveLength(5);
  });
});
