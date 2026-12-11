import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import type { DashboardData, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../utils/mergeProfiles";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { invoke } from "../../invoke-adapter";

// Foyer FICTIF de démo (Camille & Sam) : les chiffres de la maquette 4-patrimoine.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const profiles: Profile[] = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];
const foyerData = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion");
  return r.data;
})();

vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn() }));
function appFrom(d: DashboardData) {
  return {
    accounts: d.accounts, entries: d.entries, projection: d.projection, portfolios: d.portfolios, allPositions: d.positions,
    dividendsReceived: d.dividends_received, maturities: d.maturities, envelopeSummaries: d.envelope_summaries,
    accountReturns: d.account_returns, accountHistory: d.account_history, taxSavings: d.tax_savings, currency: d.currency,
    netWorth: d.net_worth, properties: d.properties, propertyUpdates: d.property_updates, history: d.history,
    households: d.households, everLoaded: true, currentProfile: "camille", profiles, reload: vi.fn(),
  };
}
let app = appFrom(foyerData);
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));

let phone = false;
vi.mock("../../platform", async (orig) => ({ ...(await orig<typeof import("../../platform")>()), useIsPhone: () => phone }));

import { PatrimoinePage } from "../PatrimoinePage";

const foyer = (): ScopeValue => ({
  scope: { kind: "foyer", householdId: "foyer-demo" }, isFoyer: true, household: null, members: profiles, foyers: [],
  setScope: vi.fn().mockResolvedValue(undefined), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(),
  chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
});

function Loc() {
  const l = useLocation();
  return <output data-testid="loc">{l.pathname + l.search}</output>;
}

function renderAt(path: string, s: ScopeValue = foyer()) {
  return render(
    <ScopeContext.Provider value={s}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/patrimoine" element={<><PatrimoinePage /><Loc /></>} />
          <Route path="/patrimoine/*" element={<Loc />} />
        </Routes>
      </MemoryRouter>
    </ScopeContext.Provider>,
  );
}
const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]+/g, " ");
const loc = () => screen.getByTestId("loc").textContent;

beforeEach(() => {
  app = appFrom(foyerData);
  phone = false;
  vi.mocked(invoke).mockReset();
  // Par défaut, les données de chacun n'arrivent jamais (la projection du foyer attend).
  vi.mocked(invoke).mockImplementation((() => new Promise(() => {})) as never);
});
/** Les données de chacun (profil de la projection du foyer) arrivent. */
const withMemberData = () =>
  vi.mocked(invoke).mockImplementation((async (cmd: string, args?: { profileId?: string }) =>
    cmd === "get_all_data" ? (args?.profileId === "sam" ? sam : camille) : undefined) as never);

describe("Patrimoine — vue foyer", () => {
  it("en-tête, patrimoine et net de sortie", () => {
    renderAt("/patrimoine");
    expect(screen.getByText("Foyer Camille & Sam · 10 comptes · 1 bien")).toBeInTheDocument();
    const summary = flat(screen.getByText("Patrimoine", { selector: ".label-micro" }).closest("section")?.textContent);
    expect(summary).toMatch(/251 141/);
    expect(summary).toMatch(/Net de sortie.*247 342/);
    expect(screen.getByRole("link", { name: /Net de sortie/ })).toHaveAttribute("href", "/fiscalite#sortie");
  });

  it("groupes par montant décroissant, en tableau dense", () => {
    renderAt("/patrimoine");
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent).filter((t) => t !== "Projection");
    expect(titles).toEqual(["Immobilier", "Épargne réglementée", "Bourse", "Assurance-vie", "Retraite & épargne salariale", "Crypto", "Revenus"]);
    const bourse = screen.getByRole("table", { name: "Bourse" });
    expect(within(bourse).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(
      ["Compte", "Solde", "Var. 2026", "Rendement", "Poids", "Plafond · échéance", "Relevé", "Ouvrir"],
    );
  });

  it("plafond atteint en ambre ; la ligne entière ouvre la fiche (ux-m08)", () => {
    renderAt("/patrimoine");
    const lep = screen.getByRole("row", { name: /Ouvrir LEP/ });
    expect(within(lep).getByText("Plafond atteint")).toBeInTheDocument();
    fireEvent.click(lep);
    expect(loc()).toBe("/patrimoine/sam:lep");
  });

  it("filtre titulaire (?qui=) : le total devient celui de Sam", () => {
    renderAt("/patrimoine");
    fireEvent.click(screen.getByRole("button", { name: "Sam" }));
    expect(loc()).toBe("/patrimoine?qui=sam");
    expect(flat(screen.getByText("Patrimoine", { selector: ".label-micro" }).closest("section")?.textContent)).toMatch(/113 650/);
    expect(screen.queryByRole("row", { name: /PEA Bourse Direct/ })).toBeNull();
  });

  it("filtre de groupe (?groupe=) avec puce de retrait", () => {
    renderAt("/patrimoine?groupe=bourse");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent).filter((t) => t !== "Projection")).toEqual(["Bourse", "Revenus"]);
    fireEvent.click(screen.getByRole("button", { name: "Retirer le filtre Bourse" }));
    expect(loc()).toBe("/patrimoine");
  });

  describe("revenus des comptes affichés", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 12, 12));
    });
    afterEach(() => vi.useRealTimers());
    const revenus = () => screen.getByRole("heading", { level: 2, name: "Revenus" }).closest("section")!;

    it("Bourse : les dividendes seuls, bruts et estimés", () => {
      renderAt("/patrimoine?groupe=bourse");
      const card = revenus();
      expect(within(card).getByText("12 derniers mois")).toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Revenus : définition" }).getAttribute("title")).toMatch(/^Brut, estimé/);
      expect(flat(card.textContent)).toMatch(/Dividendes \d/);
      expect(within(card).queryByText(/Intérêts des livrets/)).toBeNull();
    });

    it("Épargne réglementée : les intérêts courus, versés le 31/12", () => {
      renderAt("/patrimoine?groupe=livrets");
      const card = revenus();
      expect(within(card).getByText(/Intérêts des livrets/)).toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Revenus : définition" }).getAttribute("title")).toMatch(/versés le 31\/12/);
      expect(within(card).queryByText(/^Dividendes/)).toBeNull();
    });

    it("la colonne rendement d'un livret dit son taux en vigueur (daté au survol)", () => {
      renderAt("/patrimoine?groupe=livrets");
      const row = screen.getAllByRole("row").find((r) => /Livret A/.test(r.textContent ?? "") && /Camille/.test(r.textContent ?? ""))!;
      expect(flat(row.textContent)).toMatch(/1,7 %\/an/);
      expect(row.querySelector(".ui-perf")?.getAttribute("title")).toMatch(/^Taux en vigueur depuis le /);
      expect(flat(row.textContent)).not.toMatch(/taux réglementé/);
    });
  });

  it("téléphone : « Enveloppes / Classes d'actifs » sur toute la largeur", () => {
    phone = true;
    renderAt("/patrimoine");
    const seg = screen.getByRole("tab", { name: "Enveloppes" }).closest(".ui-seg");
    expect(seg).toHaveClass("ui-seg--block");
  });

  it("par classe d'actifs : mêmes montants, regroupés autrement", () => {
    renderAt("/patrimoine?par=classe");
    expect(screen.getByRole("heading", { level: 2, name: "Actions" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Immobilier" })).toBeInTheDocument();
  });

  it("par classe d'actifs : pas de positions en sous-titre des lignes", () => {
    renderAt("/patrimoine?par=classe");
    const subs = [...document.querySelectorAll(".pat-acct-sub")].map((e) => e.textContent ?? "");
    expect(subs.some((t) => /CW8\.PA|PAEEM\.PA|AI\.PA/.test(t))).toBe(false);
    phone = true;
    renderAt("/patrimoine?par=classe");
    expect([...document.querySelectorAll(".pat-acct-sub")].some((e) => /CW8\.PA/.test(e.textContent ?? ""))).toBe(false);
  });

  it("« Ajouter un compte » en foyer : créé chez le titulaire choisi, sans quitter le foyer", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "acc-new" });
    const s = foyer();
    renderAt("/patrimoine", s);
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un compte" }));
    const sheet = screen.getByRole("dialog", { name: "Nouveau compte" });
    fireEvent.click(within(sheet).getByRole("tab", { name: "Sam" }));
    fireEvent.change(within(sheet).getByLabelText("Libellé"), { target: { value: "Livret de Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Créer" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("add_account", expect.objectContaining({ profileId: "sam", label: "Livret de Sam" })),
    );
    expect(s.setScope).not.toHaveBeenCalled();
    expect(s.forgetSummaries).toHaveBeenCalledWith(["sam"]);
    await waitFor(() => expect(loc()).toBe("/patrimoine/sam:acc-new"));
  });
});

describe("Patrimoine — vue profil", () => {
  it("pas d'avatar ni de filtre titulaire ; formulaire d'ajout dans une feuille", () => {
    app = appFrom(camille);
    renderAt("/patrimoine", { ...foyer(), scope: { kind: "profile", id: "camille" }, isFoyer: false, members: [profiles[0]] });
    expect(screen.getByText("Camille · 5 comptes · 1 bien")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tous" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un compte" }));
    expect(within(screen.getByRole("dialog", { name: "Nouveau compte" })).getByLabelText("Libellé")).toBeInTheDocument();
  });
});

describe("Patrimoine : projection", () => {
  const profile = (): ScopeValue => ({ ...foyer(), isFoyer: false, scope: { kind: "profile", id: "camille" }, members: [profiles[0]] });
  afterEach(() => { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; });

  it("une carte « Projection » avec la courbe, l'horizon et le réglage du rendement, sans cible", () => {
    app = appFrom(camille);
    renderAt("/patrimoine", profile());
    const card = screen.getByRole("heading", { name: "Projection" }).closest("section")!;
    expect(card).toHaveAttribute("id", "projection");
    expect(within(card).getByRole("tablist", { name: "Horizon de projection" })).toBeInTheDocument();
    expect(within(card).getByRole("switch", { name: "Rendement supposé" })).toBeInTheDocument();
    expect(within(card).queryByText("Objectif")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Objectif long terme" })).toBeNull();
  });

  it("changer le rendement enregistre set_projection_interest", async () => {
    app = appFrom(camille);
    vi.mocked(invoke).mockResolvedValue(undefined as never);
    renderAt("/patrimoine", profile());
    fireEvent.click(screen.getByRole("switch", { name: "Rendement supposé" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_projection_interest", { enabled: expect.any(Boolean), rate: expect.any(Number) }));
  });

  it("sans plan actif, le rythme moyen ; avec, les versements programmés à la place", () => {
    const base = { ...appFrom(camille), projectionInterestEnabled: false };
    app = base;
    const { unmount } = renderAt("/patrimoine", profile());
    const card = () => screen.getByRole("heading", { name: "Projection" }).closest("section")!;
    expect(card()).toHaveTextContent("Apports : rythme moyen");
    const monthly = (re: RegExp) => Number(re.exec((card().textContent ?? "").replace(/[\s\u202f\u00a0]/g, ""))![1].replace("−", "-"));
    const trend = monthly(/12derniersmois\(([+\-−]?\d+)€\/mois/);
    unmount();

    const pea = camille.projection.per_account.find((a) => a.account_id === "pea")!;
    const plan = {
      id: "p1", account_id: "pea", kind: "buy", amount: 700, day_of_month: 5, start_date: "2026-01-05", paused: false,
      position_id: "cw8", fees: { fixed: 0, pct: 0, min: 0 }, label: "", modified_at: "2026-01-01T00:00:00Z",
    };
    app = { ...base, plans: [plan], allPositions: [...(base.allPositions ?? []), { id: "cw8" }] } as never;
    renderAt("/patrimoine", profile());
    expect(card()).toHaveTextContent("Apports : programmés");
    // La pente des 12 derniers mois, avec les 700 € du plan à la place de la moyenne du PEA.
    expect(monthly(/à([+\-−]?\d+)€\/mois\./)).toBe(trend + 700 - Math.round(pea.monthly_avg_contribution));
  });

  it("en vue foyer, la projection partagée attend les données de chacun", async () => {
    withMemberData();
    renderAt("/patrimoine");
    expect(screen.getByRole("heading", { name: "Projection" })).toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: "Rendement supposé de Sam" })).toBeInTheDocument();
  });

  it("#projection fait défiler jusqu'à la carte", async () => {
    withMemberData();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderAt("/patrimoine#projection");
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById("projection"));
    await screen.findByRole("switch", { name: "Rendement supposé de Sam" });
  });
});
