import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, act, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { DashboardData, DashboardLoan, Household, Loan, LoanInsurancePeriod, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { loanView } from "../../utils/loans";

// Foyer FICTIF de démo : l'appartement de Camille (50 %) et son prêt fictif.
const camille = camilleJson as unknown as DashboardData;
const id = camille.properties[0].id;
const TODAY = "2026-11-12";
const loan: Loan = {
  id: "pret", property_id: id, label: "Prêt immobilier", kind: "amortissable", principal: 244_000, annual_rate: 0.015,
  duration_months: 300, start_date: "2021-05-20", first_payment_date: "2021-06-05", deferral_months: 0, deferral_kind: "partiel",
};
const insurance: LoanInsurancePeriod[] = [
  { id: "banque", loan_id: "pret", start_date: "2021-05-20", label: "Contrat groupe de la banque", mode: "fixed", monthly: 69.13 },
  { id: "delegation", loan_id: "pret", start_date: "2025-03-05", label: "Délégation d'assurance", mode: "rate_on_crd", annual_rate: 0.001 },
];
const dl: DashboardLoan = { loan, adjustments: [], insurance_periods: insurance, view: loanView(loan, [], insurance, TODAY) };
const profiles: Profile[] = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];
const households: Household[] = [{
  id: "foyer", label: "Foyer", parts: 2, mutualize_ceilings: false,
  declarants: [{ profile_id: "camille", taxable_income: 1 }, { profile_id: "sam", taxable_income: 1 }],
}];

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
let app: Record<string, unknown> = {};
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));

import { PropertyDetailPage } from "../PropertyDetailPage";

const scope: ScopeValue = {
  scope: { kind: "profile", id: "camille" }, isFoyer: false, household: null, members: [profiles[0]], foyers: [],
  setScope: vi.fn(), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(), chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
};
const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]+/g, " ");
const eur = (v: number, decimals = 0) =>
  flat(v.toLocaleString("fr-FR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));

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
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 12));
  invokeMock.mockReset();
  // La fiche lit ses propriétaires (vue profil) : Camille seule ici.
  invokeMock.mockImplementation(async (cmd: string) =>
    cmd === "get_property_owners" ? { label: "", purchase_price: 1, owners: [], members: ["camille"], modified_at: "2026-11-01T00:00:00Z" } : true,
  );
  reload.mockReset();
  reload.mockResolvedValue(undefined);
  app = {
    properties: camille.properties, propertyUpdates: camille.property_updates, netWorth: camille.net_worth, loans: [dl],
    households, currency: "EUR", currentProfile: "camille", profiles, reload,
  };
});
afterEach(() => vi.useRealTimers());

/** Les écritures, sans la lecture des propriétaires de la fiche. */
const writes = () => invokeMock.mock.calls.filter(([cmd]) => cmd !== "get_property_owners");

describe("Fiche bien — prêt", () => {
  it("une carte par prêt : mensualité assurance comprise, fin datée, restant dû, capital remboursé, coût total", () => {
    renderPage();
    const card = flat(document.querySelector(".loan-card")?.textContent);
    expect(card).toContain("Prêt immobilier");
    expect(card).toContain(eur(dl.view.monthly_payment + dl.view.current_insurance, 2));
    expect(card).toContain(`dont assurance ${eur(dl.view.current_insurance, 2)}`);
    expect(card).toContain("Fin5 mai 2046");
    // Un seul prêt : restant dû et capital remboursé sont dans le bandeau du bien, pas répétés ici.
    const loanKpis = flat(document.querySelector(".loan-kpis")?.textContent);
    expect(loanKpis).not.toContain("Restant dû");
    expect(loanKpis).not.toContain("Capital remboursé");
    expect(card).toContain("Coût du crédit");
    expect(card).toContain(eur(dl.view.total_cost));
    expect(card).toMatch(/244 000 ?€ à 1,50 % sur 25 ans · depuis \S+ 20\d\d/);
    // L'assurance remplacée dit sa fin : deux « depuis » laissaient croire à deux assurances à la fois.
    expect(card).toMatch(/Contrat groupe de la banque · jusqu'au 4 mars 2025 · /);
    expect(card).toMatch(/Délégation d'assurance · depuis le 5 mars 2025 · 0,10 %\/an du restant dû/);
    // Le restant dû de la fiche suit l'échéancier, pas le dernier relevé saisi.
    const kpis = flat(document.querySelector(".ui-kpis")?.textContent);
    expect(kpis).toContain(`Capital restant dû${eur(dl.view.crd_today)}`);
    expect(kpis).toContain(`Capital remboursé${eur(dl.view.capital_repaid)}`);
  });

  it("échéancier groupé par année, l'année en cours dépliée", () => {
    renderPage();
    const years = [...document.querySelectorAll<HTMLDetailsElement>("details.loan-year")];
    expect(years.map((d) => d.querySelector(".loan-year-label")!.textContent)).toEqual(
      Array.from({ length: 26 }, (_, i) => String(2021 + i)),
    );
    expect(years.filter((d) => d.open).map((d) => d.querySelector(".loan-year-label")!.textContent)).toEqual(["2026"]);
    const rows = within(screen.getByRole("table", { name: "Échéancier 2026" })).getAllByRole("row");
    expect(rows).toHaveLength(13);
    expect(flat(rows[1].textContent)).toMatch(/^5 janv\. 2026/);
    // Une année repliée ne rend pas son tableau ; dépliée, si.
    expect(screen.queryByRole("table", { name: "Échéancier 2021" })).toBeNull();
    act(() => {
      years[0].open = true;
      fireEvent(years[0], new Event("toggle"));
    });
    expect(within(screen.getByRole("table", { name: "Échéancier 2021" })).getAllByRole("row")).toHaveLength(8);
  });

  it("« Mettre à jour » : seule la valeur est demandée, le restant dû vient du prêt", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const sheet = screen.getByRole("dialog", { name: "Mettre à jour le bien" });
    expect(within(sheet).queryByLabelText("Capital restant dû")).toBeNull();
    expect(flat(sheet.textContent)).toContain(`Restant dû selon ton prêt : ${eur(dl.view.crd_today)}`);
    await act(async () => {}); // la lecture des biens de Sam (co-déclarant)
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    // Sam n'a pas ce bien (sa lecture ne le rend pas) : sa copie n'est pas visée.
    expect(invokeMock.mock.calls.find(([c]) => c === "apply_operation")).toEqual(["apply_operation", {
      profileId: "camille",
      ops: [{ kind: "property_valuation", date: TODAY, estimated_value: 322500, targets: [{ profile_id: "camille", property_id: id }] }],
    }]);
  });

  it("Supprimer, après confirmation, en une requête", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    const sheet = screen.getByRole("dialog", { name: "Supprimer « Prêt immobilier » ?" });
    await act(async () => { fireEvent.click(within(sheet).getByRole("button", { name: "Supprimer le prêt" })); });
    expect(writes()).toEqual([["delete_loan", { profileId: "camille", loanId: "pret" }]]);
    expect(reload).toHaveBeenCalled();
  });

  it("« Corriger le restant dû » : date et montant lus sur le relevé de la banque", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Corriger le restant dû" }));
    const sheet = screen.getByRole("dialog", { name: "Corriger le restant dû" });
    fireEvent.change(within(sheet).getByLabelText("Date du relevé de la banque"), { target: { value: "2026-11-05" } });
    fireEvent.change(within(sheet).getByLabelText("Restant dû"), { target: { value: "185 000" } });
    expect(flat(sheet.textContent)).toMatch(/Selon l'échéancier : .* au 5 nov\. 2026/);
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(writes()).toEqual([["add_loan_adjustment", { profileId: "camille", loanId: "pret", date: "2026-11-05", outstanding: 185000 }]]);
  });

  it("« Changer d'assurance » : assureur, date d'effet, taux sur le restant dû", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Changer d'assurance" }));
    const sheet = screen.getByRole("dialog", { name: "Changer d'assurance" });
    fireEvent.change(within(sheet).getByLabelText("Assureur"), { target: { value: "Nouvel assureur" } });
    fireEvent.change(within(sheet).getByLabelText("Date d'effet"), { target: { value: "2026-12-05" } });
    fireEvent.click(within(sheet).getByRole("tab", { name: "Taux sur le restant dû" }));
    fireEvent.change(within(sheet).getByLabelText("Taux annuel (%)"), { target: { value: "0,08" } });
    // 0,08 %/an des 197 876,96 € dus avant l'échéance du 5 déc. 2026, pas 0 (le prêt enregistré a son id).
    expect(flat(sheet.textContent)).toContain(eur(13.19, 2));
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(writes()).toEqual([["add_loan_insurance", {
      profileId: "camille", loanId: "pret",
      period: { start_date: "2026-12-05", label: "Nouvel assureur", mode: "rate_on_crd", annual_rate: 0.0008 },
    }]]);
  });

  it("Ajouter un prêt : aperçu de la mensualité, et chaque copie d'un bien commun est visée", async () => {
    app = { ...app, loans: [] };
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === "get_all_data" ? { properties: [{ id: "copie-sam", label: "Appartement Lyon 7e", purchase_price: 298000, share: 0.5 }] } : { id: "nouveau" },
    );
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un prêt" }));
    const sheet = screen.getByRole("dialog", { name: "Ajouter un prêt" });
    fireEvent.change(within(sheet).getByLabelText("Montant emprunté"), { target: { value: "200 000" } });
    fireEvent.change(within(sheet).getByLabelText("Taux annuel (%)"), { target: { value: "3,5" } });
    fireEvent.change(within(sheet).getByLabelText("Déblocage des fonds"), { target: { value: "2024-01-10" } });
    expect((within(sheet).getByLabelText("Première échéance") as HTMLInputElement).value).toBe("2024-02-10");
    fireEvent.change(within(sheet).getByLabelText("Première échéance"), { target: { value: "2024-02-05" } });
    expect(flat(sheet.textContent)).toContain(`Mensualité${eur(1001.25, 2)}`);
    expect(flat(sheet.textContent)).toContain("dernière échéance le 5 janv. 2049");
    await waitFor(() => expect(within(sheet).getByText(/Bien commun/)).toBeInTheDocument());
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(invokeMock).toHaveBeenCalledWith("add_loan", {
      profileId: "camille",
      loan: {
        label: "Prêt immobilier", kind: "amortissable", principal: 200000, annual_rate: 0.035, duration_months: 300,
        start_date: "2024-01-10", first_payment_date: "2024-02-05", deferral_months: 0, deferral_kind: "partiel",
      },
      targets: [{ profile_id: "camille", property_id: id }, { profile_id: "sam", property_id: "copie-sam" }],
      insurance: [],
    });
  });

  it("un refus du serveur s'affiche tel quel, la feuille reste ouverte", async () => {
    renderPage();
    invokeMock.mockRejectedValue(new (await import("../../api-error")).ApiError(400, "La correction ne peut pas précéder le déblocage du prêt."));
    fireEvent.click(screen.getByRole("button", { name: "Corriger le restant dû" }));
    const sheet = screen.getByRole("dialog", { name: "Corriger le restant dû" });
    fireEvent.change(within(sheet).getByLabelText("Restant dû"), { target: { value: "185 000" } });
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(within(sheet).getByRole("alert").textContent).toBe("La correction ne peut pas précéder le déblocage du prêt.");
  });
});
