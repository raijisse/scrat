import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { DashboardData } from "../../types";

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
  watchlist: [
    { ticker: "SU.PA", label: "Schneider Electric", added_at: "2026-09-14", modified_at: "" },
    { ticker: "TTE.PA", label: "TotalEnergies", added_at: "2026-10-05", modified_at: "" },
  ],
  price_alerts: [{ ticker: "TTE.PA", direction: "below", price: 55, modified_at: "" }],
  market_quotes: { "SU.PA": q(238.45, 1.32), "TTE.PA": q(54.62, -1.91) },
} as unknown as DashboardData;
const sam = {
  accounts: [], portfolios: {},
  watchlist: [{ ticker: "SU.PA", label: "Schneider Electric", added_at: "2026-10-20", modified_at: "" }],
  price_alerts: [], market_quotes: { "SU.PA": q(238.45, 1.32) },
} as unknown as DashboardData;

let foyer = false;
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    scopeParts: foyer ? [{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }] : [{ profileId: "camille", data: camille }],
    profiles: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
    reload: vi.fn(async () => ({ accounts: [], projection: null })),
    currency: "EUR",
  }),
}));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => (foyer
    ? { isFoyer: true, scope: { kind: "foyer", householdId: "f" }, members: [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }] }
    : { isFoyer: false, scope: { kind: "profile", id: "camille" }, members: [{ id: "camille", name: "Camille" }] }),
  useWriteProfile: () => (foyer
    ? { canWrite: false, profileId: null, reason: "foyer", chooseLabel: "Choisir le profil", chooseProfile: vi.fn() }
    : { canWrite: true, profileId: "camille", reason: null, chooseLabel: "Choisir le profil", chooseProfile: vi.fn() }),
}));
import { MarchesPage } from "../MarchesPage";
import { resetCandles } from "../../components/marches/useMarket";

const text = (el: Element) => (el.textContent ?? "").replace(/[\s  ]+/g, "");

beforeEach(() => {
  foyer = false;
  resetCandles();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { ticker?: string; query?: string }) => {
    if (cmd === "get_candles") return { ticker: args.ticker, currency: "EUR", candles: [] };
    if (cmd === "search_ticker") return [{ symbol: "OR.PA", name: "L'Oréal", exchange: "PAR", quote_type: "EQUITY" }];
    if (cmd === "follow_stock") return { ticker: "OR.PA", label: "L'Oréal", added_at: "2026-12-03", modified_at: "" };
    return null;
  });
});

const renderPage = () => render(<MemoryRouter><MarchesPage /></MemoryRouter>);

describe("MarchesPage", () => {
  it("lists followed stocks, then held stocks one row per ticker", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Marchés" })).toBeInTheDocument();
    const followed = screen.getByRole("list", { name: "Suivis" });
    const rows = within(followed).getAllByRole("link");
    expect(rows.map((r) => r.getAttribute("href"))).toEqual(["/marches/SU.PA", "/marches/TTE.PA"]);
    expect(text(rows[0])).toContain("238,45€");
    expect(text(rows[1])).toContain("Atteinte");
    const held = screen.getByRole("list", { name: "Détenus" });
    const heldRows = within(held).getAllByRole("link");
    expect(heldRows).toHaveLength(1);
    expect(text(heldRows[0])).toContain("PEA·PER");
  });

  it("follows a stock from the search sheet", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Suivre un titre" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Titre" }), { target: { value: "oreal" } });
    fireEvent.click(await screen.findByRole("button", { name: /L'Oréal/ }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("follow_stock", { profileId: "camille", ticker: "OR.PA", label: "L'Oréal" }));
  });

  it("foyer view: who follows, and no write button", () => {
    foyer = true;
    renderPage();
    expect(screen.queryByRole("button", { name: "Suivre un titre" })).toBeNull();
    expect(screen.getByRole("button", { name: "Choisir le profil" })).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Suivis" })).getAllByRole("link");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByLabelText("Suivi par Camille et Sam")).toBeInTheDocument();
  });
});
