import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { DashboardData, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { ToastProvider } from "../../components/ui";

// Zones d'un titre (foyer FICTIF de démo) : enregistrer ou réinitialiser se
// confirme, et « Annuler » remet les zones d'avant (audit du 23/11/2026, S4).
const camille = camilleJson as unknown as DashboardData;
const profiles: Profile[] = [{ id: "camille", name: "Camille", color: "" }];
const reload = vi.fn();
const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../components/GeoMap", () => ({ GeoMap: () => null }));
vi.mock("../../components/GeoDonut", () => ({ GeoDonut: () => null }));

const d = camille;
let app: Record<string, unknown> = {};
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));
import { ComptesDetailPage } from "../ComptesDetailPage";

const scope: ScopeValue = {
  scope: { kind: "profile", id: "camille" }, isFoyer: false, household: null, members: profiles, foyers: [],
  setScope: vi.fn().mockResolvedValue(undefined), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(),
  chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
};

beforeEach(() => {
  localStorage.clear();
  app = {
    accounts: d.accounts, entries: d.entries, projection: d.projection, portfolios: d.portfolios, allPositions: d.positions,
    dividendsReceived: d.dividends_received, maturities: d.maturities, envelopeSummaries: d.envelope_summaries,
    accountReturns: d.account_returns, accountHistory: d.account_history, taxSavings: d.tax_savings, currency: d.currency,
    netWorth: d.net_worth, properties: d.properties, propertyUpdates: d.property_updates, history: d.history,
    households: d.households, everLoaded: true, currentProfile: "camille", profiles, reload, deleteEntry: vi.fn(),
    operations: [], tickerZones: { "CW8.PA": [{ zone: "Japon", weight: 1 }] },
  };
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(true);
  reload.mockReset().mockResolvedValue(undefined);
});

function renderPea() {
  render(
    <ToastProvider>
      <ScopeContext.Provider value={scope}>
        <MemoryRouter initialEntries={["/patrimoine/pea"]}>
          <Routes>
            <Route path="/patrimoine/:accountId" element={<ComptesDetailPage />} />
          </Routes>
        </MemoryRouter>
      </ScopeContext.Provider>
    </ToastProvider>,
  );
}
const badge = (ticker: string) => screen.getByText(ticker, { selector: ".geo-asset-ticker" }).parentElement!.querySelector("button")!;
async function undo(message: string) {
  const toast = screen.getByRole("status");
  expect(toast).toHaveTextContent(message);
  invokeMock.mockClear();
  await act(async () => {
    fireEvent.click(within(toast).getByRole("button", { name: "Annuler" }));
  });
  expect(toast).toHaveTextContent("Annulé");
  return invokeMock.mock.calls;
}

describe("Fiche compte — zones : confirmées, et défaites d'un geste", () => {
  it("enregistrer des zones : Annuler remet celles d'avant", async () => {
    renderPea();
    fireEvent.click(badge("CW8.PA"));
    const dialog = screen.getByRole("dialog", { name: /Zones/ });
    fireEvent.change(within(dialog).getByLabelText("Zone"), { target: { value: "Europe" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" })); });
    expect(await undo("Zones de CW8.PA enregistrées")).toEqual([
      ["set_ticker_zones", { profileId: "camille", ticker: "CW8.PA", zones: [{ zone: "Japon", weight: 1 }] }],
    ]);
  });

  it("réinitialiser : Annuler remet les zones propres au titre", async () => {
    renderPea();
    fireEvent.click(badge("CW8.PA"));
    const dialog = screen.getByRole("dialog", { name: /Zones/ });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Réinitialiser" })); });
    expect(invokeMock).toHaveBeenCalledWith("set_ticker_zones", { profileId: "camille", ticker: "CW8.PA", zones: [] });
    expect(await undo("Zones de CW8.PA réinitialisées")).toEqual([
      ["set_ticker_zones", { profileId: "camille", ticker: "CW8.PA", zones: [{ zone: "Japon", weight: 1 }] }],
    ]);
  });

  it("un titre sans zones à lui : Annuler revient à la table par défaut", async () => {
    renderPea();
    fireEvent.click(badge("AI.PA"));
    const dialog = screen.getByRole("dialog", { name: /Zones/ });
    expect(within(dialog).queryByRole("button", { name: "Réinitialiser" })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Zone"), { target: { value: "Europe" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" })); });
    expect(await undo("Zones de AI.PA enregistrées")).toEqual([
      ["set_ticker_zones", { profileId: "camille", ticker: "AI.PA", zones: [] }],
    ]);
  });
});
