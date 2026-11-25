import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { DashboardData, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { ToastProvider } from "../../components/ui";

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
import { PropertyUpdateSheet } from "../../components/PropertyForm";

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
  it("fil d'Ariane : les pages parentes seules, le titre n'y est pas répété", () => {
    renderPage();
    const nav = screen.getByRole("navigation", { name: "Fil d'Ariane" });
    expect([...nav.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Patrimoine", "Immobilier"]);
    expect(nav.querySelector(".ui-crumbs-parent")?.textContent).toBe("Immobilier");
  });

  it("libellés en clair (ux-d14) et part nette = quote-part × (valeur − restant dû)", () => {
    renderPage();
    const kpis = flat(document.querySelector(".ui-kpis")?.textContent);
    expect(kpis).toMatch(/Valeur estimée.*322 500/);
    expect(kpis).toMatch(/Capital restant dû.*199 510/);
    expect(kpis).toMatch(/Capital remboursé.*14 490/);
    // La part nette n'apparaît plus qu'en tête (sans date), sa définition derrière « i ».
    expect(kpis).not.toMatch(/Part nette/);
    const head = flat(document.querySelector(".acct-head-right")?.textContent);
    expect(head).toMatch(/^Part nette.*61 495/);
    expect(head).not.toMatch(/ au /);
    expect(screen.getByRole("button", { name: "Part nette : définition" })).toHaveAttribute("title", "Part détenue × (valeur − restant dû).");
    expect(screen.queryByText(/Equity|CRD/)).toBeNull();
  });

  // Revue lot 5 : la passe texte avait retiré « tout le bien » ; à côté de la part nette, on ne savait plus.
  it("quote-part 50 % : les montants du bien entier le disent", () => {
    renderPage();
    // « Valeur nette » et non « Payé » : le chiffre compte la réestimation.
    expect(screen.getByRole("heading", { name: "Valeur nette et restant dû · bien entier" })).toBeInTheDocument();
    expect(flat(document.querySelector(".ui-kpis")?.textContent)).toMatch(/Capital remboursé.*depuis le .* 20\d\d · bien entier/);
    expect(flat(document.querySelector(".ui-kpis")?.textContent)).toMatch(/ta part 99 755/);
  });

  it("même pourcentage de valeur nette pour tous les co-propriétaires (calc14) : 38 %", () => {
    renderPage();
    expect(screen.getByRole("img", { name: /Valeur nette 38\s%/ })).toBeInTheDocument();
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
    // Un seul format de pastille, générique : « Camille · 50 % ».
    expect(flat(document.querySelector(".ui-page-head, header")?.textContent ?? document.body.textContent)).toMatch(/Camille · 50 %/);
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

describe("Fiche bien — ce qui est enregistré se voit et se défait", () => {
  const renderWithToasts = (path = `/patrimoine/biens/${id}`) =>
    render(
      <ScopeContext.Provider value={scope}>
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <Routes>
              <Route path="/patrimoine/biens/:propertyId" element={<PropertyDetailPage />} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </ScopeContext.Provider>,
    );

  it("enregistrer : « Estimation du … enregistrée » et Annuler, qui la défait en une requête puis relit", async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "apply_operation" ? [{ id: "op-new" }] : true));
    renderWithToasts();
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const sheet = screen.getByRole("dialog", { name: "Mettre à jour le bien" });
    fireEvent.change(within(sheet).getByLabelText("Date de l'estimation"), { target: { value: "2026-11-12" } });
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("Estimation du 12 nov. 2026 enregistrée");
    invokeMock.mockClear();
    reload.mockClear();
    await act(async () => { fireEvent.click(within(toast).getByRole("button", { name: "Annuler" })); });
    expect(invokeMock.mock.calls).toEqual([["delete_operation", { profileId: "camille", operationId: "op-new" }]]);
    expect(reload).toHaveBeenCalled();
    expect(toast).toHaveTextContent("Estimation du 12 nov. 2026 retirée");
  });

  it("Entrée passe au champ suivant (date, valeur, restant dû) sans enregistrer ; seul le dernier enregistre", async () => {
    invokeMock.mockImplementation(async () => [{ id: "op-new" }]);
    const last = { id: "u", property_id: "studio", date: "2026-10-28", estimated_value: 187000, crd: 118762.22 };
    render(<PropertyUpdateSheet profileId="camille" propertyId="studio" label="Studio" last={last} currency="EUR" onClose={() => {}} onSaved={() => {}} />);
    const enter = async (el: HTMLElement) => {
      await act(async () => {
        if (fireEvent.keyDown(el, { key: "Enter", code: "Enter" })) fireEvent.submit(document.getElementById("property-update")!);
      });
    };
    const date = screen.getByLabelText("Date de l'estimation");
    const value = screen.getByLabelText("Valeur estimée du bien");
    const crd = screen.getByLabelText("Capital restant dû");
    expect([date, value, crd].map((el) => el.getAttribute("enterkeyhint"))).toEqual(["next", "next", "done"]);
    await enter(date);
    expect(document.activeElement).toBe(value);
    fireEvent.change(value, { target: { value: "192 000" } });
    await enter(value);
    expect(document.activeElement).toBe(crd);
    expect(invokeMock).not.toHaveBeenCalled();
    await enter(crd);
    expect(invokeMock.mock.calls[0][1].ops[0]).toMatchObject({ estimated_value: 192000, crd: 118762.22 });
  });

  it("bien commun : l'estimation vise chaque copie, en une opération que le toast annule d'un coup", async () => {
    const sam = { id: "sam", name: "Sam", color: "" };
    const household = { id: "h", label: "Foyer", parts: 2, declarants: [{ profile_id: "camille", taxable_income: 0 }, { profile_id: "sam", taxable_income: 0 }] };
    Object.assign(app, { profiles: [...profiles, sam], households: [household] });
    invokeMock.mockImplementation(async (cmd: string, args?: { profileId?: string }) => {
      if (cmd === "get_all_data" && args?.profileId === "sam") return { properties: [{ ...camille.properties[0], id: "sam-apt" }] };
      return cmd === "apply_operation" ? [{ id: "op-new" }] : true;
    });
    try {
      renderWithToasts();
      fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
      const sheet = screen.getByRole("dialog", { name: "Mettre à jour le bien" });
      await act(async () => {});
      await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
      const writes = invokeMock.mock.calls.filter(([c]) => c === "apply_operation");
      expect(writes).toHaveLength(1);
      expect(writes[0][1].ops[0].targets).toEqual([{ profile_id: "camille", property_id: id }, { profile_id: "sam", property_id: "sam-apt" }]);
      invokeMock.mockClear();
      await act(async () => { fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Annuler" })); });
      expect(invokeMock.mock.calls.filter(([c]) => c !== "get_all_data")).toEqual([["delete_operation", { profileId: "camille", operationId: "op-new" }]]);
    } finally {
      Object.assign(app, { profiles, households: undefined });
    }
  });

  it("une date qui a déjà son estimation : la feuille dit qu'elle la remplace", () => {
    renderWithToasts();
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const sheet = screen.getByRole("dialog", { name: "Mettre à jour le bien" });
    expect(within(sheet).queryByText(/Remplace/)).toBeNull();
    fireEvent.change(within(sheet).getByLabelText("Date de l'estimation"), { target: { value: "2026-10-01" } });
    expect(within(sheet).getByText("Remplace l'estimation du 1er oct. 2026.")).toBeInTheDocument();
  });

  it("pré-rempli au centime : enregistrer sans rien toucher réécrit le dernier relevé tel quel", async () => {
    invokeMock.mockImplementation(async () => [{ id: "op-new" }]);
    const last = { id: "u", property_id: "studio", date: "2026-10-28", estimated_value: 187000.5, crd: 118762.22 };
    render(<PropertyUpdateSheet profileId="camille" propertyId="studio" label="Studio" last={last} currency="EUR" onClose={() => {}} onSaved={() => {}} />);
    expect((screen.getByLabelText("Capital restant dû") as HTMLInputElement).value).toBe("118762,22");
    await act(async () => { fireEvent.submit(document.getElementById("property-update")!); });
    expect(invokeMock.mock.calls[0][1].ops[0]).toMatchObject({ estimated_value: 187000.5, crd: 118762.22 });
  });

  it("« Ajoute le prêt » (lien du point) ouvre directement l'ajout du prêt", () => {
    renderWithToasts(`/patrimoine/biens/${id}?pret=ajouter`);
    expect(screen.getByRole("dialog", { name: "Ajouter un prêt" })).toBeInTheDocument();
  });
});
