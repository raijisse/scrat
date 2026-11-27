import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Household, Portfolio, Profile } from "../../types";
import type { ScopeValue } from "../../ScopeContext";

const reload = vi.fn();
const CAMILLE: Profile = { id: "camille", name: "Camille", color: "#000" };
const SAM: Profile = { id: "sam", name: "Sam", color: "#000" };
const HH: Household = {
  id: "foyer", label: "Foyer Camille & Sam", parts: 2.5, mutualize_ceilings: true,
  declarants: [{ profile_id: "camille", taxable_income: 46000 }, { profile_id: "sam", taxable_income: 38500 }],
};
const acc = (id: string, label: string, envelope_type: Account["envelope_type"], extra: Partial<Account> = {}): Account => ({
  id, label, envelope_type, initial_balance: 0, target: 0, color: "#000", target_history: {}, ...extra,
});
const projRow = (account_id: string, current_balance: number) => ({
  account_id, current_balance, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: false,
});

function foyerData() {
  const portfolios: Record<string, Portfolio> = { "sam:cto": { lines: [], total_cost: 0, total_value: 11806, total_gain: 2384, total_gain_pct: 0 } };
  return {
    portfolios,
    everLoaded: true, profiles: [CAMILLE, SAM], households: [HH], currency: "EUR", reload,
    accounts: [
      acc("camille:livret-a", "Livret A", "livret_a"),
      acc("camille:pea", "PEA Bourse Direct", "pea", { initial_balance: 17674 }),
      acc("sam:cto", "CTO Trade Republic", "cto"),
    ],
    entries: [], allPositions: [], properties: [], propertyUpdates: [],
    projection: { per_account: [projRow("camille:livret-a", 20655), projRow("camille:pea", 23602), projRow("sam:cto", 11881)], total_current: 0, total_target: 0, estimated_target_date: null },
    envelopeSummaries: [
      { account_id: "camille:livret-a", envelope_type: "livret_a", label: "Livret A", plafond: 22950, basis: "balance", basis_amount: 20655, remaining: 2295, pct: 90, near_limit: false },
    ],
    maturities: [{ account_id: "camille:pea", envelope_type: "pea", maturity_years: 5, matured: true, maturity_date: "2026-03-15", months_remaining: null, opening_year: 2021, needs_opening_date: false }],
    taxSavings: [{ household_id: "foyer", total_deductible: 600, total_saving: 180, marginal_rate: 0.3, complete: true,
      per_declarant: [{ profile_id: "camille", deductible: 600, saving: 180 }, { profile_id: "sam", deductible: 0, saving: 0 }] }],
    ceilingStatus: [],
    netWorth: { total_savings: 56138, total_equity: 0, total: 56138, latent_exit_tax: 1851, properties: [] },
  };
}

let appData: ReturnType<typeof foyerData> = foyerData();
let scopeValue: Partial<ScopeValue> = {};
let hidden = false;

vi.mock("../../AppDataContext", () => ({ useAppData: () => appData }));
vi.mock("../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden, toggle: vi.fn() }) }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => scopeValue,
}));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(null) }));

import { FiscalitePage } from "../FiscalitePage";

const foyerScope = (): Partial<ScopeValue> => ({
  scope: { kind: "foyer", householdId: "foyer" }, isFoyer: true, household: HH, members: [CAMILLE, SAM],
  foyers: [HH], setScope: vi.fn(),
});
const profileScope = (id: string): Partial<ScopeValue> => ({
  scope: { kind: "profile", id }, isFoyer: false, household: null, members: [], foyers: [HH], setScope: vi.fn(),
});

const renderPage = () => render(<MemoryRouter><FiscalitePage /></MemoryRouter>);

beforeEach(() => {
  appData = foyerData();
  scopeValue = foyerScope();
  hidden = false;
});

describe("FiscalitePage — vue foyer", () => {
  it("en-tête : foyer, parts, revenus et TMI", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Fiscalité & foyer" })).toBeInTheDocument();
    expect(screen.getByText(/Foyer.Camille.&.Sam · 2,5.parts · revenus.84.500.€ · TMI.30.%/)).toBeInTheDocument();
  });

  it("plus de tuiles en tête : chaque chiffre vit dans sa carte", () => {
    renderPage();
    expect(document.querySelector(".ui-kpi-card")).toBeNull();
    expect(document.querySelector(".fisc-kpis")).toBeNull();
  });

  it("si tout était retiré : net de sortie = patrimoine − impôt latent du serveur, en tête de la carte", () => {
    renderPage();
    const card = screen.getByRole("heading", { name: "Si tout était retiré aujourd'hui" }).closest(".ui-card") as HTMLElement;
    const flat = card.textContent!.replace(/\s/g, "");
    expect(flat).toMatch(/Netdesortie54287€/);
    expect(flat).toMatch(/Impôtlatent1851€/);
    expect(flat).toMatch(/avantimpôt56138€/);
    // Le total du tableau redisait l'en-tête.
    expect(within(card).queryByText("Total estimé")).toBeNull();
  });

  it("la résidence principale entre au tableau, exonérée : les nets retombent sur le net de sortie", () => {
    appData = {
      ...foyerData(),
      properties: [{ id: "camille:rp", label: "Appartement Lyon 7e", purchase_price: 300000, share: 0.5, usage: "principale" }],
      propertyUpdates: [{ id: "u1", property_id: "camille:rp", date: "2026-01-01", estimated_value: 320000, crd: 120000 }],
    } as unknown as typeof appData;
    renderPage();
    const table = screen.getByRole("table", { name: /Impôt latent et valeur nette de sortie/ });
    const row = within(table).getByText("Appartement Lyon 7e").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent(/résidence principale/);
    expect(row).toHaveTextContent(/exonérée/);
    expect(row.textContent!.replace(/\s/g, "")).toMatch(/100000€/);
  });

  it("un bien sans usage renseigné a sa ligne : usage à renseigner, impôt non estimé", () => {
    appData = {
      ...foyerData(),
      properties: [{ id: "camille:rp", label: "Appartement Lyon 7e", purchase_price: 300000, share: 0.5 }],
      propertyUpdates: [{ id: "u1", property_id: "camille:rp", date: "2026-01-01", estimated_value: 320000, crd: 120000 }],
    } as unknown as typeof appData;
    renderPage();
    const table = screen.getByRole("table", { name: /Impôt latent et valeur nette de sortie/ });
    const row = within(table).getByText("Appartement Lyon 7e").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent(/usage à renseigner/);
    expect(row).toHaveTextContent(/non estimé/);
  });

  it("impôt latent par compte : PEA de plus de 5 ans aux prélèvements sociaux, CTO à la flat tax", () => {
    renderPage();
    const table = screen.getByRole("table", { name: /Impôt latent et valeur nette de sortie/ });
    // Cible des liens « Net de sortie › » (accueil, patrimoine).
    expect(table.closest("#sortie")).not.toBeNull();
    expect(within(table).getByText("PEA Bourse Direct")).toBeInTheDocument();
    expect(within(table).getByText(/PS · 18,6/)).toBeInTheDocument();
    expect(within(table).getByText(/Flat tax · 31,4/)).toBeInTheDocument();
  });

  it("assurance-vie estimée ; seul le PEL reste « non estimé »", () => {
    appData.accounts.push(acc("camille:av", "Assurance-vie Linxea", "assurance_vie", { initial_balance: 19100 }), acc("sam:pel", "PEL", "pel"));
    appData.projection.per_account.push(projRow("camille:av", 19960), projRow("sam:pel", 5000));
    renderPage();
    const table = screen.getByRole("table", { name: /Impôt latent et valeur nette de sortie/ });
    const row = (name: string) => within(table).getByText(name).closest("tr") as HTMLElement;
    expect(row("Assurance-vie Linxea")).toHaveTextContent(/AV · 30\s%/);
    expect(row("Assurance-vie Linxea")).toHaveTextContent(/258/);
    expect(row("Autres enveloppes")).toHaveTextContent(/PEL.*non estimé/);
  });

  it("carte PER en tête : datée, l'impôt évité une seule fois, versé par personne", () => {
    renderPage();
    const card = screen.getByRole("heading", { name: /^PER · avant le 31 déc\. \d{4}$/ }).closest(".ui-card") as HTMLElement;
    expect(card.textContent!.replace(/\s/g, "")).toMatch(/180€d'impôtenmoins/);
    expect(screen.getAllByText(/d'impôt en moins/)).toHaveLength(1);
    expect(within(card).getByText("Camille").closest("li")!.textContent!.replace(/\s/g, "")).toMatch(/600€versés/);
    // « avant le 31 déc. » : dans la carte, le titre seul le dit.
    expect(within(card).getAllByText(/avant le 31 déc\./)).toHaveLength(1);
  });

  // Retour de Régis (14/11/2026) : le rappel se répétait quatre fois sur la page.
  it("plafond PER non suivi : « Plafond non renseigné » une seule fois, dans la carte PER, avec son lien", () => {
    renderPage();
    expect(screen.getAllByText(/plafond non renseigné/i)).toHaveLength(1);
    const card = screen.getByRole("heading", { name: /^PER · avant/ }).closest(".ui-card") as HTMLElement;
    expect(within(card).getByText(/Plafond non renseigné/)).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Plafond PER : définition" }).getAttribute("title")).toMatch(/Plafond épargne retraite/);
    fireEvent.click(within(card).getByRole("button", { name: "Renseigner" }));
    expect(screen.getByRole("dialog", { name: "Foyer fiscal" })).toBeInTheDocument();
  });

  it("PER bloqué jusqu'à la retraite : une note de la carte PER, plus une échéance", () => {
    appData.accounts.push(acc("camille:per", "PER Linxea", "per", { initial_balance: 6000 }));
    appData.projection.per_account.push(projRow("camille:per", 6600));
    renderPage();
    const card = screen.getByRole("heading", { name: /^PER · avant/ }).closest(".ui-card") as HTMLElement;
    expect(within(card).getByText(/Bloqué jusqu'à la retraite/)).toBeInTheDocument();
    const deadlinesCard = screen.getByRole("heading", { name: "Échéances" }).closest(".ui-card") as HTMLElement;
    expect(within(deadlinesCard).queryByText(/bloqué jusqu'à la retraite/i)).toBeNull();
  });

  it("échéances : une seule liste, sans frise, avec le repère du jour", () => {
    appData.accounts.push(acc("camille:av", "Assurance-vie Linxea", "assurance_vie", { initial_balance: 19100 }));
    appData.maturities.push({ account_id: "camille:av", envelope_type: "assurance_vie", maturity_years: 8, matured: false, maturity_date: "2099-06-01", months_remaining: null, opening_year: 2091, needs_opening_date: false });
    renderPage();
    const card = screen.getByRole("heading", { name: "Échéances" }).closest(".ui-card") as HTMLElement;
    expect(card.querySelector(".fisc-tl")).toBeNull();
    expect(card.querySelectorAll("ul")).toHaveLength(1);
    const items = [...card.querySelectorAll("li")].map((li) => li.textContent);
    const today = items.findIndex((t) => /Aujourd'hui/.test(t ?? ""));
    expect(items.findIndex((t) => /PEA de Camille/.test(t ?? ""))).toBeLessThan(today);
    expect(items.findIndex((t) => /Assurance-vie de Camille/.test(t ?? ""))).toBeGreaterThan(today);
  });

  // Plus de liste permanente « Pas encore ouvert » : le LDDS n'est proposé
  // qu'à qui a un Livret A plein, sur une ligne qu'on peut masquer.
  it("parts du foyer ; pas de suggestion d'ouverture tant qu'aucun Livret A n'est plein", () => {
    renderPage();
    expect(screen.getByText("Parts du foyer")).toBeInTheDocument();
    // « Versé en 2026 » : déjà dans Objectifs, par personne.
    expect(screen.queryByText(/^Versé en/)).toBeNull();
    expect(screen.queryByText(/Pas encore ouvert/)).toBeNull();
    expect(screen.queryByText(/non ouvert/)).toBeNull();
  });

  it("Livret A plein sans LDDS : une ligne « LDDS : non ouvert », masquable et retenue", () => {
    localStorage.removeItem("scrat.fiscalite.suggestions.masquees");
    appData.envelopeSummaries = appData.envelopeSummaries.map((e) =>
      e.account_id === "camille:livret-a" ? { ...e, basis_amount: 22950, remaining: 0, pct: 100 } : e);
    const { unmount } = renderPage();
    const line = screen.getByText(/non ouvert/).closest(".ui-callout") as HTMLElement;
    expect(line).toHaveTextContent(/LDDS de Camille : non ouvert · plafond 12\s?000/);
    fireEvent.click(within(line).getByRole("button", { name: "Masquer" }));
    expect(screen.queryByText(/non ouvert/)).toBeNull();
    unmount();
    renderPage();
    expect(screen.queryByText(/non ouvert/)).toBeNull();
    localStorage.removeItem("scrat.fiscalite.suggestions.masquees");
  });

  it("« À surveiller » complet et échéances", () => {
    renderPage();
    expect(screen.getByText("À surveiller")).toBeInTheDocument();
    // Cible de « À surveiller › Tout voir » (accueil).
    expect(screen.getByText("À surveiller").closest("#surveiller")).not.toBeNull();
    expect(screen.getByText("PEA de Camille · 5 ans")).toBeInTheDocument();
  });

  it("mode confidentialité : aucun montant", () => {
    hidden = true;
    renderPage();
    expect(document.body.textContent).not.toMatch(/54\s?287|1\s?851|180\s?€/);
  });

  it("pas de phrase récit en tête : les cartes disent déjà l'impôt évité et la sortie", () => {
    renderPage();
    expect(screen.queryByText(/ont fait économiser/)).toBeNull();
    expect(document.querySelector(".fisc-narrative")).toBeNull();
    expect(screen.getByRole("button", { name: "Si tout était retiré aujourd'hui : définition" })).toBeInTheDocument();
  });
});

describe("FiscalitePage — vue profil", () => {
  it("sans foyer fiscal : invite à le configurer, le reste fonctionne", () => {
    appData = { ...foyerData(), households: [], taxSavings: [],
      accounts: [acc("livret-a", "Livret A", "livret_a")],
      envelopeSummaries: [{ account_id: "livret-a", envelope_type: "livret_a", label: "Livret A", plafond: 22950, basis: "balance", basis_amount: 1000, remaining: 21950, pct: 4.4, near_limit: false }],
      maturities: [], portfolios: {}, projection: { per_account: [projRow("livret-a", 1000)], total_current: 0, total_target: 0, estimated_target_date: null },
    };
    scopeValue = { ...profileScope("camille"), foyers: [] };
    renderPage();
    expect(screen.getByText(/Camille · aucun.foyer.fiscal/)).toBeInTheDocument();
    expect(screen.getByText("Configure ton foyer fiscal")).toBeInTheDocument();
    expect(screen.getByText(/^Livrets : reste/)).toHaveTextContent(/21\s?950/);
  });

  it("dans un foyer : propose la vue foyer", () => {
    const setScope = vi.fn();
    appData = { ...foyerData(), accounts: [acc("pea", "PEA Bourse Direct", "pea")], envelopeSummaries: [], maturities: [] };
    scopeValue = { ...profileScope("camille"), setScope };
    renderPage();
    // La mutualisation des plafonds se dit dans la carte PER, plus ici.
    expect(screen.queryByText("Plafonds PER mutualisés")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Voir la vue foyer" }));
    expect(setScope).toHaveBeenCalledWith({ kind: "foyer", householdId: "foyer" });
  });
});

describe("FiscalitePage — abonnements", () => {
  it("ne sont plus sur la page : ils vivent sur l'Accueil", () => {
    appData = { ...foyerData(), subscriptions: [{ id: "camille:box", label: "box", amount: 40, every_months: 1, debit_date: "2026-11-05", shared: false, modified_at: "2026-11-01T00:00:00Z" }] } as typeof appData;
    renderPage();
    expect(screen.queryByRole("heading", { name: "Abonnements" })).toBeNull();
  });
});
