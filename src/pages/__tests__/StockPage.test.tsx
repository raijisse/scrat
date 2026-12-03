import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { DashboardData } from "../../types";
import { ApiError } from "../../api-error";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const q = (price: number, change_pct: number) => ({ price, change_pct, currency: "EUR", updated_at: "17:35:00" });
const acc = (id: string, label: string, envelope_type: string) => ({ id, label, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type });
const line = (id: string, account_id: string, shares: number, avg: number, price: number) => ({
  position: { id, account_id, ticker: "CW8.PA", label: "Amundi MSCI World", shares, avg_cost: avg, shares_history: [] },
  current_price: price, change_pct: 0.27, market_value: shares * price, unrealized_gain: shares * (price - avg), unrealized_gain_pct: null,
});
const pf = (lines: unknown[]) => ({ lines, total_cost: 0, total_value: 0, total_gain: 0, total_gain_pct: 0 });
const camille = {
  accounts: [acc("pea", "PEA Bourse Direct", "pea"), acc("per", "PER Linxea", "per")],
  portfolios: { pea: pf([line("a", "pea", 25, 468, 711.81)]), per: pf([line("b", "per", 8, 540, 711.81)]) },
  watchlist: [{ ticker: "TTE.PA", label: "TotalEnergies", added_at: "2026-10-05", modified_at: "" }],
  price_alerts: [{ ticker: "TTE.PA", direction: "below", price: 55, modified_at: "" }],
  market_quotes: { "TTE.PA": q(54.62, -1.91) },
} as unknown as DashboardData;

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    scopeParts: [{ profileId: "camille", data: camille }],
    profiles: [{ id: "camille", name: "Camille", color: "" }],
    reload: vi.fn(async () => ({ accounts: [], projection: null })),
  }),
}));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({ isFoyer: false, scope: { kind: "profile", id: "camille" }, members: [{ id: "camille", name: "Camille" }] }),
  useWriteProfile: () => ({ canWrite: true, profileId: "camille", reason: null, chooseLabel: "Choisir le profil", chooseProfile: vi.fn() }),
}));
import { StockPage } from "../StockPage";
import { resetCandles } from "../../components/marches/useMarket";

const candles = Array.from({ length: 60 }, (_, i) => {
  const c = 50 + i * 0.1;
  return { date: `2026-${String(9 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, open: c, high: c + 1, low: c - 1, close: c };
});

let withCandles = true;
beforeEach(() => {
  withCandles = true;
  resetCandles();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { ticker?: string }) => {
    if (cmd === "get_candles") return { ticker: args.ticker, currency: "EUR", candles: withCandles ? candles : [] };
    return true;
  });
});

const renderAt = (ticker: string) =>
  render(
    <MemoryRouter initialEntries={[`/marches/${ticker}`]}>
      <Routes>
        <Route path="/marches/:ticker" element={<StockPage />} />
      </Routes>
    </MemoryRouter>,
  );
const text = (el: Element) => (el.textContent ?? "").replace(/[\s  ]+/g, "");

describe("StockPage", () => {
  it("a stock held on two accounts: one card per account, each linking to its line", () => {
    renderAt("CW8.PA");
    expect(screen.getByRole("heading", { level: 1, name: "Amundi MSCI World" })).toBeInTheDocument();
    const pea = screen.getByRole("link", { name: "PEA Bourse Direct" });
    expect(pea).toHaveAttribute("href", "/patrimoine/pea?position=a");
    expect(screen.getByRole("link", { name: "PER Linxea" })).toHaveAttribute("href", "/patrimoine/per?position=b");
    const card = pea.closest("section")!;
    expect(text(card)).toContain("Prixderevient468,00€");
  });

  it("a followed stock with an alert: edit it, remove it, unfollow", async () => {
    renderAt("TTE.PA");
    const alert = screen.getByRole("heading", { name: "Alerte" }).closest("section")!;
    expect(text(alert)).toContain("Sous55,00€");
    fireEvent.click(within(alert).getByRole("button", { name: "Modifier" }));
    const sheet = screen.getByRole("dialog", { name: "Alerte" });
    fireEvent.change(within(sheet).getByRole("textbox", { name: "Seuil" }), { target: { value: "50" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_price_alert", { profileId: "camille", ticker: "TTE.PA", direction: "below", price: 50 }));
    fireEvent.click(within(alert).getByRole("button", { name: "Retirer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_price_alert", { profileId: "camille", ticker: "TTE.PA" }));
    fireEvent.click(screen.getByRole("button", { name: "Ne plus suivre" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("unfollow_stock", { profileId: "camille", ticker: "TTE.PA" }));
  });

  it("a refused action shows its message; no alert button on a stock neither followed nor held", async () => {
    invokeMock.mockImplementation(async (cmd: string, args: { ticker?: string }) => {
      if (cmd === "get_candles") return { ticker: args.ticker, currency: "EUR", candles };
      if (cmd === "unfollow_stock") throw new ApiError(409, "Titre non suivi : « TTE.PA »");
      return true;
    });
    const { unmount } = renderAt("TTE.PA");
    fireEvent.click(screen.getByRole("button", { name: "Ne plus suivre" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Titre non suivi");
    unmount();
    renderAt("OR.PA");
    expect(screen.queryByRole("button", { name: "Ajouter une alerte" })).toBeNull();
    expect(screen.getByRole("button", { name: "Suivre" })).toBeInTheDocument();
  });

  it("no candles: no chart, no crash", async () => {
    withCandles = false;
    renderAt("TTE.PA");
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("get_candles", { ticker: "TTE.PA" }));
    expect(screen.queryByRole("img", { name: "Chandeliers" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Alerte" })).toBeInTheDocument();
  });

  it("with candles: the chart and the one-year figures", async () => {
    renderAt("TTE.PA");
    expect(await screen.findByRole("img", { name: "Chandeliers" })).toBeInTheDocument();
    expect(screen.getByText("Haut 1 an")).toBeInTheDocument();
  });
});
