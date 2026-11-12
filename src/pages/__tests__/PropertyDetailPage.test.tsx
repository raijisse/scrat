import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { DashboardData, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";

// Foyer FICTIF de démo : l'appartement de Camille (quote-part 50 %).
const camille = camilleJson as unknown as DashboardData;
const profiles: Profile[] = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];
const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
const app = {
  properties: camille.properties, propertyUpdates: camille.property_updates, netWorth: camille.net_worth,
  currency: "EUR", currentProfile: "camille", profiles, reload,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));

import { PropertyDetailPage } from "../PropertyDetailPage";

const scope: ScopeValue = {
  scope: { kind: "profile", id: "camille" }, isFoyer: false, household: null, members: profiles, foyers: [],
  setScope: vi.fn(), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(), chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
};
const id = camille.properties[0].id;
/** get_property_owners : Camille et Sam, 50 % chacun. */
const read = {
  label: camille.properties[0].label, purchase_price: camille.properties[0].purchase_price, members: ["camille", "sam"], modified_at: "2026-11-01T00:00:00Z",
  owners: [
    { profile_id: "camille", property_id: id, share: 0.5, statements: 8, loans: 0 },
    { profile_id: "sam", property_id: "sam-apt", share: 0.5, statements: 8, loans: 0 },
  ],
};
const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]+/g, " ");

function renderPage() {
  return render(
    <ScopeContext.Provider value={scope}>
      <MemoryRouter initialEntries={[`/patrimoine/biens/${id}`]}>
        <Routes>
          <Route path="/patrimoine/biens/:propertyId" element={<PropertyDetailPage />} />
        </Routes>
      </MemoryRouter>
    </ScopeContext.Provider>,
  );
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "get_property_owners" ? { ...read, owners: [{ ...read.owners[0], share: 1 }] } : undefined));
  reload.mockReset();
  vi.mocked(scope.forgetSummaries).mockReset();
});

describe("Fiche bien", () => {
  it("libellés en clair (ux-d14) et part nette = quote-part × (valeur − restant dû)", () => {
    renderPage();
    const kpis = flat(document.querySelector(".ui-kpis")?.textContent);
    expect(kpis).toMatch(/Valeur estimée.*322 500/);
    expect(kpis).toMatch(/Capital restant dû.*199 510/);
    expect(kpis).toMatch(/Capital remboursé.*14 490/);
    expect(kpis).toMatch(/Part nette.*61 495/);
    expect(screen.queryByText(/Equity|CRD/)).toBeNull();
  });

  it("même pourcentage payé pour tous les co-propriétaires (calc14) : 38 %", () => {
    renderPage();
    expect(screen.getByRole("img", { name: /Payé 38\s%/ })).toBeInTheDocument();
  });

  it("historique des estimations, le plus récent d'abord", () => {
    renderPage();
    const rows = within(screen.getByRole("table", { name: "Historique des estimations" })).getAllByRole("row");
    expect(rows).toHaveLength(9);
    expect(flat(rows[1].textContent)).toMatch(/1er oct\. 2026.*322 500/);
  });

  it("mise à jour : valeur et capital restant dû, pré-remplis ; un relevé de bien en une requête", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const sheet = screen.getByRole("dialog", { name: "Mettre à jour le bien" });
    expect((within(sheet).getByLabelText("Valeur estimée du bien") as HTMLInputElement).value).toBe("322500");
    fireEvent.change(within(sheet).getByLabelText("Capital restant dû"), { target: { value: "198 000" } });
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd !== "get_property_owners")).toEqual([
      ["apply_operation", {
        profileId: "camille",
        ops: [{ kind: "property_valuation", date: expect.any(String), estimated_value: 322500, crd: 198000, targets: [{ profile_id: "camille", property_id: id }] }],
      }],
    ]);
    expect(reload).toHaveBeenCalled();
  });

  it("modifier le bien en vue profil : les résumés des autres propriétaires sont oubliés (le sélecteur les relit)", async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "get_property_owners" ? read : cmd === "update_property" ? { id, share: 0.6 } : undefined));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Modifier le bien" }));
    const sheet = await screen.findByRole("dialog", { name: "Modifier le bien" });
    fireEvent.change(await within(sheet).findByLabelText("Part de Camille (%)"), { target: { value: "60" } });
    fireEvent.change(within(sheet).getByLabelText("Part de Sam (%)"), { target: { value: "40" } });
    await act(async () => { fireEvent.click(within(sheet).getByRole("button", { name: "Enregistrer" })); });
    expect(scope.forgetSummaries).toHaveBeenCalledWith(["camille", "sam"]);
    expect(reload).toHaveBeenCalled();
  });

  it("vue profil : les autres propriétaires en chips, qui ouvrent « Modifier le bien »", async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "get_property_owners" ? read : undefined));
    renderPage();
    const sam = await screen.findByRole("button", { name: /^Sam · 50\s%$/ });
    expect(flat(document.querySelector(".ui-page-head, header")?.textContent ?? document.body.textContent)).toMatch(/Ta part : 50 %/);
    expect(invokeMock).toHaveBeenCalledWith("get_property_owners", { profileId: "camille", propertyId: id });
    fireEvent.click(sam);
    expect(await screen.findByRole("dialog", { name: "Modifier le bien" })).toBeTruthy();
  });

  it("vue profil, bien à soi seul : pas d'autre chip", async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "get_property_owners" ? { ...read, owners: [{ ...read.owners[0], share: 1 }] } : undefined));
    renderPage();
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /Sam/ })).toBeNull();
  });
});

