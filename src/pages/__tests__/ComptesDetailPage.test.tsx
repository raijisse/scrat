import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act, cleanup } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { DashboardData, Entry, OperationRecord, Profile } from "../../types";
import { ApiError } from "../../api-error";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../utils/mergeProfiles";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { todayLocalIso } from "../../utils/dates";

// Foyer FICTIF de démo (Camille & Sam) : les chiffres de la maquette 5-fiche-pea.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const profiles: Profile[] = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];

const reload = vi.fn();
const deleteEntry = vi.fn();
const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../components/GeoMap", () => ({ GeoMap: () => null }));
vi.mock("../../components/GeoDonut", () => ({ GeoDonut: () => null }));

function appFrom(d: DashboardData) {
  return {
    accounts: d.accounts, entries: d.entries, projection: d.projection, portfolios: d.portfolios, allPositions: d.positions,
    dividendsReceived: d.dividends_received, maturities: d.maturities, envelopeSummaries: d.envelope_summaries,
    accountReturns: d.account_returns, accountHistory: d.account_history, taxSavings: d.tax_savings, currency: d.currency,
    netWorth: d.net_worth, properties: d.properties, propertyUpdates: d.property_updates, history: d.history,
    households: d.households, everLoaded: true, currentProfile: "camille", profiles, reload, deleteEntry,
    operations: d.operations ?? [], tickerZones: d.ticker_zones ?? {},
    scopeParts: [{ profileId: "camille", data: d }],
  };
}
let app = appFrom(camille);
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));

import { ComptesDetailPage } from "../ComptesDetailPage";

function scope(over: Partial<ScopeValue> = {}): ScopeValue {
  return {
    scope: { kind: "profile", id: "camille" }, isFoyer: false, household: null, members: [profiles[0]], foyers: [],
    setScope: vi.fn().mockResolvedValue(undefined), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(),
    chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(), ...over,
  };
}

function renderAt(id: string, s: ScopeValue = scope()) {
  return render(
    <ScopeContext.Provider value={s}>
      <MemoryRouter initialEntries={[`/patrimoine/${id}`]}>
        <Routes>
          <Route path="/patrimoine/:accountId" element={<ComptesDetailPage />} />
          <Route path="/patrimoine" element={<p>page patrimoine</p>} />
        </Routes>
      </MemoryRouter>
    </ScopeContext.Provider>,
  );
}

const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]+/g, " ");
const kpi = (label: string) => flat(screen.getByText(label, { selector: "dt" }).closest(".ui-kpi")?.textContent);
/** Le journal est replié par défaut sur ordinateur : on l'ouvre. */
const openJournal = () => fireEvent.click(screen.getByRole("button", { name: /^Opérations/ }));

beforeEach(() => {
  app = appFrom(camille);
  localStorage.removeItem("scrat.compte.operations.open");
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  reload.mockReset();
  deleteEntry.mockReset();
  deleteEntry.mockResolvedValue(undefined);
});

describe("Fiche compte — réserve et projets", () => {
  /** L'exemple de Régis : Livret A à 22 950 €, réserve 20 000 €, montre 1 000 €, maison 1 950 €. */
  function withProjects(): DashboardData {
    const d = structuredClone(camille);
    const others = d.projection.per_account.filter((p) => p.account_id !== "livret-a");
    d.projection = {
      ...d.projection,
      per_account: [
        { account_id: "livret-a", current_balance: 22950, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true },
        ...others,
      ],
    };
    const project = (id: string, label: string, amount: number, month: string) =>
      ({ id, label, amount, month, shared: false, keeps_value: true, status: "active" as const, done_at: null, modified_at: "" });
    const part = (projectId: string, base: number) =>
      ({ project_profile_id: "camille", project_id: projectId, account_id: "livret-a", base_amount: base, base_month: "2026-11", monthly: 0, modified_at: "" });
    d.projects = [project("montre", "Montre", 5000, "2028-12"), project("maison", "Maison", 30000, "2032-03")];
    d.project_parts = [part("montre", 1000), part("maison", 1950)];
    d.project_reserve = 20000;
    return d;
  }

  it("Livret A : la réserve, puis chaque projet, sans « Disponible » à 0", () => {
    app = appFrom(withProjects());
    renderAt("livret-a");
    const card = screen.getByRole("heading", { name: "Projets" }).closest("section")!;
    const t = (card.textContent ?? "").replace(/[\s\u202f\u00a0]+/g, "");
    expect(t).toContain("Réserve20000€");
    expect(t).toContain("Montre1000€");
    expect(t).toContain("Maison1950€");
    expect(t).not.toContain("Disponible");
  });

  it("un PEA sans part : pas de carte", () => {
    app = appFrom(withProjects());
    renderAt("pea");
    expect(screen.queryByRole("heading", { name: "Projets" })).toBeNull();
  });
});

describe("Fiche compte — PEA (maquette 5-fiche-pea)", () => {
  it("en-tête : titre, titulaire, enveloppe, ouverture, plus de 5 ans", () => {
    renderAt("pea");
    expect(screen.getByRole("heading", { level: 1, name: "PEA Bourse Direct" })).toBeInTheDocument();
    // Fil d'Ariane : les pages parentes seules, le titre n'y est pas répété.
    expect(flat(screen.getByRole("navigation", { name: "Fil d'Ariane" }).textContent)).toBe("PatrimoineBourse");
    for (const t of ["Plan d'épargne en actions", "Ouvert le 15 mars 2021", "Plus de 5 ans"]) expect(screen.getByText(t)).toBeInTheDocument();
  });

  it("indicateurs : versé net, plus-value latente, impôt si retrait total, net de sortie", () => {
    renderAt("pea");
    expect(kpi("Versé net")).toContain("17 674");
    expect(kpi("Plus-value latente")).toContain("+5 928");
    expect(kpi("Plus-value latente")).toContain("+33,5 % des versements");
    expect(kpi("Impôt si retrait total")).toContain("1 103");
    // Le taux et son assiette ; « estimé » est dans l'icône d'info.
    expect(kpi("Impôt si retrait total")).toMatch(/18,6 % sur les gains$/);
    expect(kpi("Valeur nette de sortie")).toContain("22 500");
    // Les définitions passent dans l'icône d'info, plus sous le chiffre.
    expect(screen.getByRole("button", { name: "Versé net : définition" })).toHaveAttribute("title", "Versements moins retraits, depuis l'ouverture.");
    expect(kpi("Versé net")).not.toMatch(/depuis l'ouverture/);
    expect(kpi("Valeur nette de sortie")).not.toMatch(/toucherait/);
  });

  it("PEA de moins de 5 ans : l'impôt d'aujourd'hui, et celui dès l'échéance sur une ligne", () => {
    app = { ...app, maturities: app.maturities.map((m) => (m.account_id === "pea" ? { ...m, matured: false, maturity_date: "2027-03-15", months_remaining: 16 } : m)) };
    renderAt("pea");
    expect(kpi("Impôt si retrait total")).toMatch(/1 86[12]/);
    expect(kpi("Impôt si retrait total")).toMatch(/1 103 ?€ dès le 15 mars 2027/);
    // Valeur nette de sortie : 23 603 € de solde − 1 103 € de prélèvements sociaux.
    expect(kpi("Valeur nette de sortie")).toMatch(/22 500 ?€ dès le 15 mars 2027/);
    expect(flat(screen.getByRole("button", { name: "Impôt si retrait total : définition" }).getAttribute("title"))).toMatch(/Dès le 15 mars 2027 \(5 ans\) : prélèvements sociaux seuls, 18,6 %/);
  });

  it("rendement suivi (XIRR serveur), sans note de bas de carte qui le commente", () => {
    renderAt("pea");
    expect(screen.getAllByText("+39,0 %").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Le rendement court depuis le début du suivi/)).toBeNull();
    expect(screen.queryByText(/Cours en direct/)).toBeNull();
  });

  it("plafond de versements visible (marc00) : 17 751 € sur 150 000 €", () => {
    renderAt("pea");
    const card = screen.getByText("Plafond de versements").closest("section")!;
    expect(flat(card.textContent)).toMatch(/17 751.*150 000/);
    expect(within(card).getByRole("progressbar", { name: /Plafond/ })).toHaveAttribute("aria-valuenow", "12");
  });

  // Demande de Régis (14/11/2026) : le journal replié par défaut, réductible.
  it("journal replié par défaut : une ligne (nombre, dernière date avec l'année), s'ouvre et s'en souvient", () => {
    const { unmount } = renderAt("pea");
    const toggle = screen.getByRole("button", { name: /^Opérations/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(flat(toggle.textContent)).toMatch(/^Opérations\d+ · dernière le 3 oct\. 2026$/);
    expect(screen.queryAllByTestId("op-row")).toHaveLength(0);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByTestId("op-row").length).toBeGreaterThan(0);
    // Le choix est retenu sur l'appareil : la fiche suivante s'ouvre dépliée.
    unmount();
    renderAt("pea");
    expect(screen.getByRole("button", { name: /^Opérations/ })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: /^Opérations/ }));
    expect(screen.queryAllByTestId("op-row")).toHaveLength(0);
  });

  it("journal typé : versements et achats, dates françaises, aucun « +0 € » anonyme", () => {
    renderAt("pea");
    openJournal();
    const rows = screen.getAllByTestId("op-row");
    expect(rows.length).toBe(8);
    // Le détail ne redit plus « Virement vers le plan » : la colonne Opération le dit.
    expect(flat(rows[0].textContent)).toMatch(/3 oct\. 2026.*Versement.*\+527,00/);
    expect(flat(rows[0].textContent)).not.toMatch(/Virement/);
    expect(flat(rows[1].textContent)).toMatch(/Achat.*CW8\.PA.*\+1 part/);
    for (const r of rows) expect(flat(r.textContent)).not.toMatch(/\+0(,00)? €/);
    fireEvent.click(screen.getByRole("button", { name: "Tout voir" }));
    expect(screen.getAllByTestId("op-row").length).toBeGreaterThan(8);
  });

  it("supprimer une saisie : depuis la feuille de l'opération, avec confirmation", async () => {
    renderAt("pea");
    openJournal();
    fireEvent.click(screen.getAllByTestId("op-row")[0]);
    const dialog = screen.getByRole("dialog", { name: "Versement" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Supprimer l'opération" }));
    expect(deleteEntry).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Confirmer la suppression" })); });
    expect(deleteEntry).toHaveBeenCalledTimes(1);
  });

  it("Opération › Versement : Entrée enregistre en une requête, solde calculé par le serveur", async () => {
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    const dialog = screen.getByRole("dialog", { name: "Opération" });
    expect(within(dialog).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Versement", "Retrait", "Achat", "Vente", "Dividende", "Correction"]);
    const input = within(dialog).getByLabelText("Montant versé");
    fireEvent.change(input, { target: { value: "100,50" } });
    await act(async () => { fireEvent.submit(input.closest("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", { ops: [{ kind: "deposit", account_id: "pea", date: todayLocalIso(), amount: 100.5, deductible: false }], expectedCash: 130 }],
    ]);
    expect(reload).toHaveBeenCalled();
  });

  it("une écriture ne referme sa feuille qu'une fois les données relues (sinon l'opération suivante part d'espèces périmées)", async () => {
    // Régression e2e : sur réseau lent, Opération › Versement 10 € puis aussitôt
    // Versement 20 € écrivait un solde « ancien + 20 » — les 10 € disparaissaient du solde.
    let release: () => void = () => {};
    reload.mockImplementation(() => new Promise<void>((r) => { release = r; }));
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    const dialog = screen.getByRole("dialog", { name: "Opération" });
    const input = within(dialog).getByLabelText("Montant versé");
    fireEvent.change(input, { target: { value: "10" } });
    await act(async () => { fireEvent.submit(input.closest("form")!); });
    expect(invokeMock).toHaveBeenCalledWith("apply_operation", expect.objectContaining({ ops: [expect.objectContaining({ kind: "deposit", amount: 10 })] }));
    expect(screen.getByRole("dialog", { name: "Opération" })).toBeInTheDocument();
    await act(async () => { release(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Opération" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const upd = screen.getByRole("dialog", { name: "Mettre à jour les liquidités" });
    fireEvent.change(within(upd).getByLabelText(/^Liquidités au/), { target: { value: "430" } });
    await act(async () => { fireEvent.submit(upd.querySelector("form")!); });
    expect(screen.getByRole("dialog", { name: "Mettre à jour les liquidités" })).toBeInTheDocument();
    await act(async () => { release(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Mettre à jour les liquidités" })).toBeNull());
  });

  it("une ligne ouvre ses actions ; Acheter pré-remplit un cours lisible (ux-m07)", () => {
    renderAt("pea");
    fireEvent.click(screen.getByRole("row", { name: /CW8\.PA : détail et actions/ }));
    const sheet = screen.getByRole("dialog", { name: "CW8.PA" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Acheter" }));
    const op = screen.getByRole("dialog", { name: "Opération" });
    expect(within(op).getByRole("tab", { name: "Achat" })).toHaveAttribute("aria-selected", "true");
    expect((within(op).getByLabelText("Cours d'achat") as HTMLInputElement).value).toMatch(/^\d+(,\d{1,4})?$/);
  });

  it("la fiche d'une ligne montre son ISIN, cherché par le serveur", async () => {
    invokeMock.mockImplementation((cmd: string, args: { ticker?: string }) =>
      Promise.resolve(cmd === "get_isin" && args.ticker === "CW8.PA" ? "LU1681043599" : null));
    renderAt("pea");
    fireEvent.click(screen.getByRole("row", { name: /CW8\.PA : détail et actions/ }));
    const sheet = screen.getByRole("dialog", { name: "CW8.PA" });
    expect(await within(sheet).findByText("LU1681043599")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("get_isin", { ticker: "CW8.PA" });
    cleanup();
    renderAt("pea");
    fireEvent.click(screen.getByRole("row", { name: /AI\.PA : détail et actions/ }));
    const other = screen.getByRole("dialog", { name: "AI.PA" });
    await waitFor(() => expect(flat(within(other).getByText("ISIN").parentElement?.textContent)).toBe("ISIN—"));
  });

  it("Mettre à jour : un relevé = nouveau solde + part versée, en une requête", async () => {
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const dialog = screen.getByRole("dialog", { name: "Mettre à jour les liquidités" });
    fireEvent.change(within(dialog).getByLabelText(/^Liquidités au/), { target: { value: "430" } });
    fireEvent.change(within(dialog).getByLabelText(/^Dont versé/), { target: { value: "300" } });
    await act(async () => { fireEvent.submit(dialog.querySelector("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", { ops: [{ kind: "releve", account_id: "pea", date: todayLocalIso(), balance: 430, contribution: 300, deductible: false }], expectedCash: 130 }],
    ]);
  });

  it("supprimer le compte : confirmation tapée, puis retour au patrimoine", async () => {
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: "Gérer le compte" }));
    fireEvent.click(screen.getByRole("button", { name: "Supprimer le compte" }));
    fireEvent.change(screen.getByLabelText(/supprimer/), { target: { value: "supprimer" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Supprimer" })); });
    expect(invokeMock).toHaveBeenCalledWith("delete_account", { accountId: "pea" });
    await waitFor(() => expect(screen.getByText("page patrimoine")).toBeInTheDocument());
  });
});

describe("Fiche compte — programmés", () => {
  const dca = {
    id: "p1", account_id: "pea", kind: "buy" as const, amount: 750, day_of_month: 5, start_date: "2026-11-05", paused: false,
    position_id: camille.positions[0].id, fees: { fixed: 1.9, pct: 0, min: 0 }, label: "", modified_at: "2026-11-01T00:00:00Z",
  };

  it("sans plan : pas de carte, « Programmer un versement » dans Gérer le compte", () => {
    renderAt("pea");
    expect(screen.queryByRole("heading", { name: "Programmés" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Gérer le compte" }));
    fireEvent.click(screen.getByRole("button", { name: "Programmer un versement" }));
    expect(screen.getByRole("dialog", { name: "Programmer" })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  // Revue lot 5 : Objectifs prenait les plans, la fiche gardait le rythme moyen.
  it("l'objectif du compte suit le rythme de ses plans actifs", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 12, 12));
    try {
      const goal = () => flat(screen.getByRole("heading", { name: "Objectif du compte" }).closest("section")?.textContent);
      const { unmount } = renderAt("pea");
      expect(goal()).toMatch(/vers oct\. 2030 à 355 ?€\/mois/);
      unmount();
      app = { ...appFrom(camille), plans: [dca] } as typeof app;
      renderAt("pea");
      // (40 000 − 23 602) / 750 → 22 mois.
      expect(goal()).toMatch(/vers sept\. 2028 à 750 ?€\/mois/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("avec un plan : la carte de ses plans, et seulement ceux du compte", () => {
    app = { ...appFrom(camille), plans: [dca, { ...dca, id: "p2", account_id: "av", kind: "deposit", position_id: undefined }] } as typeof app;
    renderAt("pea");
    const card = screen.getByRole("heading", { name: "Programmés" }).closest("section")!;
    expect(within(card).getAllByRole("listitem")).toHaveLength(1);
    expect(card).toHaveTextContent(/CW8\.PA/);
  });
});

describe("Fiche compte — autres enveloppes", () => {
  it("livret : onglets Intérêts (pas d'achat), impôt nul, plafond de dépôt", () => {
    renderAt("livret-a");
    // 0 € suffit : « exonérés » est dit une fois, dans la carte fiscale.
    expect(kpi("Impôt si retrait total")).toMatch(/0 ?€$/);
    expect(flat(document.querySelector(".ui-kpis")?.textContent)).not.toMatch(/du versé|des versements/);
    expect(screen.getByText("exonérés")).toBeInTheDocument();
    expect(screen.getByText("Plafond de dépôt")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    const tabs = within(screen.getByRole("dialog", { name: "Opération" })).getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["Versement", "Retrait", "Intérêts", "Correction"]);
  });

  describe("livret : taux en vigueur, intérêts de l'année et revenus (12 novembre 2026)", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 12, 12));
    });
    afterEach(() => vi.useRealTimers());

    it("« Intérêts estimés 2026 · crédités le 31 déc. 2026 », par quinzaine sur les soldes saisis", () => {
      renderAt("livret-a");
      // 12 quinzaines à 1,7 % (janvier, août-décembre) et 12 à 1,5 %, sur 19 155 € → 20 655 € : 321,37 €.
      expect(kpi("Intérêts estimés 2026")).toMatch(/^Intérêts estimés 2026 ?321 ?€ ?crédités le 31 déc\. 2026$/);
    });

    it("l'évolution dit le taux en vigueur, daté, quelle que soit la période", () => {
      renderAt("livret-a");
      const since = () => screen.getByText("depuis le 1er août 2026", { selector: ".ui-perf-sub" });
      expect(flat(since().closest(".ui-perf")?.textContent)).toMatch(/^1,7 %\/an/);
      expect(since().closest(".ui-perf")).toHaveAttribute("title", "Taux en vigueur depuis le 1er août 2026");
      fireEvent.click(screen.getByRole("tab", { name: "1A" }));
      expect(since()).toBeInTheDocument();
    });

    it("revenus : intérêts courus sur 12 mois, versés le 31/12", () => {
      renderAt("livret-a");
      const card = screen.getByRole("heading", { level: 2, name: "Revenus" }).closest("section")!;
      expect(within(card).getByText(/Intérêts des livrets/)).toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Revenus : définition" }).getAttribute("title")).toMatch(/versés le 31\/12/);
    });

    it("PEA : la carte revenus remplace la liste des dividendes", () => {
      renderAt("pea");
      const card = screen.getByRole("heading", { level: 2, name: "Revenus" }).closest("section")!;
      expect(flat(card.textContent)).toMatch(/Dividendes 37/);
      expect(screen.queryByText("Dividendes reçus")).toBeNull();
    });
  });

  it("assurance-vie de moins de 8 ans : 12,8 % + PS 17,2 % sur le gain, estimé", () => {
    renderAt("av");
    // Gain 19 959,99 − (15 800 + 3 300) = 859,99 ; × 30 % = 258.
    expect(kpi("Impôt si retrait total")).toContain("258");
    expect(kpi("Impôt si retrait total")).toMatch(/30 % sur les gains$/);
    expect(kpi("Valeur nette de sortie")).toContain("19 702");
    expect(screen.getByText("8 ans le 1er juin 2027")).toBeInTheDocument();
    // Avant 8 ans, la note dit ce qui change à l'échéance (plus de « 7,5 % jusqu'à 150 000 € » hors sujet).
    expect(flat(document.querySelector(".acct-note")?.textContent)).toMatch(/^Après 8 ans : abattement de \d[\d ]* ?€\/an sur les gains, puis 7,5 %$/);
    // La date d'ouverture n'est plus redite dans la carte : la pastille de l'en-tête la porte.
    expect(screen.queryByText("Ouverture")).toBeNull();
  });

  it("PER : versements déduits à la TMI du foyer, gains en flat tax ; sans revenus, non estimé", () => {
    renderAt("per");
    // 5 000 versés réputés déduits × 30 % + 225,21 de gain × 31,4 % = 1 571.
    // Un PER est bloqué jusqu'à la retraite : « à la sortie », pas « retrait total ».
    expect(screen.queryByText("Impôt si retrait total", { selector: "dt" })).toBeNull();
    expect(kpi("Impôt à la sortie")).toContain("1 571");
    expect(kpi("Impôt à la sortie")).toMatch(/30 % sur les versements · 31,4 % sur les gains$/);
    cleanup();
    app = { ...appFrom(camille), taxSavings: camille.tax_savings.map((s) => ({ ...s, complete: false })) };
    renderAt("per");
    expect(kpi("Impôt à la sortie")).toMatch(/— ?TMI inconnue$/);
    expect(screen.queryByText("Valeur nette de sortie", { selector: "dt" })).toBeNull();
  });

  it("placement jamais réévalué : « — · non réévalué depuis le … » (rend06)", () => {
    const { per: _per, ...rest } = camille.account_returns;
    app = { ...appFrom(camille), accountReturns: rest };
    renderAt("per");
    expect(screen.getByText(/non réévalué depuis le/)).toBeInTheDocument();
  });

  it("compte titres sans ligne avec un solde : « Ajouter une ligne » ouvre l'achat (rend10)", () => {
    app = { ...appFrom(camille), portfolios: {}, allPositions: [] };
    renderAt("pea");
    expect(screen.getByText("Aucune ligne")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter une ligne" }));
    const op = screen.getByRole("dialog", { name: "Opération" });
    expect(within(op).getByLabelText(/Ligne déjà détenue/)).toBeChecked();
  });
});

describe("Fiche compte — vue foyer", () => {
  const foyer = () => {
    const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
    if (!r.ok) throw new Error("fusion");
    app = appFrom(r.data);
    return scope({ scope: { kind: "foyer", householdId: "foyer-demo" }, isFoyer: true, members: profiles });
  };

  it("modifier le compte en foyer : écrit chez le titulaire (id local), sans quitter le foyer", async () => {
    // N6 : plus de « Profil de Sam » qui basculait l'appareil sur Sam.
    const s = foyer();
    renderAt("sam:cto", s);
    expect(screen.getByRole("heading", { level: 1, name: "CTO Trade Republic" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Gérer le compte" }));
    expect(screen.queryByRole("button", { name: "Profil de Sam" })).toBeNull();
    expect(screen.queryByText(/se fait depuis le profil/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Modifier le compte" }));
    const sheet = screen.getByRole("dialog", { name: "Modifier le compte" });
    fireEvent.change(within(sheet).getByLabelText("Libellé"), { target: { value: "CTO de Sam" } });
    fireEvent.change(within(sheet).getByLabelText("Classe d'actif (part cash)"), { target: { value: "bonds" } });
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["update_account", expect.objectContaining({ profileId: "sam", accountId: "cto", label: "CTO de Sam" })],
      ["set_account_asset_class", { profileId: "sam", accountId: "cto", assetClass: "bonds" }],
    ]);
    expect(s.setScope).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
  });

  it("supprimer le compte en foyer : chez le titulaire, puis retour au patrimoine, toujours en foyer", async () => {
    const s = foyer();
    renderAt("sam:cto", s);
    fireEvent.click(screen.getByRole("button", { name: "Gérer le compte" }));
    fireEvent.click(screen.getByRole("button", { name: "Supprimer le compte" }));
    fireEvent.change(screen.getByLabelText(/supprimer/), { target: { value: "supprimer" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Supprimer" })); });
    expect(invokeMock).toHaveBeenCalledWith("delete_account", { profileId: "sam", accountId: "cto" });
    expect(s.setScope).not.toHaveBeenCalled();
    expect(screen.getByText("page patrimoine")).toBeInTheDocument();
  });

  it("« Mettre à jour » écrit chez le titulaire (id local) en une requête, sans quitter le foyer", async () => {
    const s = foyer();
    renderAt("sam:livret-a", s);
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const dialog = screen.getByRole("dialog", { name: /Mettre à jour/ });
    fireEvent.change(within(dialog).getAllByRole("textbox")[0], { target: { value: "17 029" } });
    await act(async () => { fireEvent.submit(dialog.querySelector("form")!); });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock.mock.calls[0][0]).toBe("apply_operation");
    expect(invokeMock.mock.calls[0][1]).toMatchObject({ profileId: "sam", ops: [{ kind: "releve", account_id: "livret-a", balance: 17029 }] });
    expect(s.setScope).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
  });

  it("programmer depuis le foyer : le plan part chez le titulaire, ids locaux", async () => {
    renderAt("sam:livret-a", foyer());
    expect(screen.queryByRole("heading", { name: "Programmés" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Gérer le compte" }));
    fireEvent.click(screen.getByRole("button", { name: "Programmer un versement" }));
    const sheet = screen.getByRole("dialog", { name: "Programmer" });
    fireEvent.change(within(sheet).getByLabelText("Montant par mois"), { target: { value: "50" } });
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock.mock.calls[0]).toEqual([
      "add_plan",
      { profileId: "sam", plan: expect.objectContaining({ account_id: "livret-a", kind: "deposit", amount: 50, position_id: null }) },
    ]);
  });

  it("« Opération » aussi : un versement sur le Livret A de Sam", async () => {
    renderAt("sam:livret-a", foyer());
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    const op = screen.getByRole("dialog", { name: "Opération" });
    fireEvent.change(within(op).getByLabelText(/Montant/), { target: { value: "100" } });
    await act(async () => { fireEvent.submit(op.querySelector("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", expect.objectContaining({ profileId: "sam", ops: [expect.objectContaining({ kind: "deposit", account_id: "livret-a", amount: 100 })] })],
    ]);
  });
});

describe("Fiche compte — un geste = une requête", () => {
  it("Achat daté : une opération ; avant le dernier relevé, les parts seules bougent", async () => {
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    const op = screen.getByRole("dialog", { name: "Opération" });
    fireEvent.click(within(op).getByRole("tab", { name: "Achat" }));
    fireEvent.change(within(op).getByLabelText("Parts"), { target: { value: "1" } });
    fireEvent.change(within(op).getByLabelText("Cours d'achat"), { target: { value: "500" } });
    fireEvent.change(within(op).getByLabelText(/^Date/), { target: { value: "2026-09-15" } });
    expect(within(op).getByText(/Avant le dernier relevé \(le 3 octobre 2026\) : parts seules/)).toBeInTheDocument();
    expect(within(op).queryByLabelText("Versement préalable")).toBeNull();
    await act(async () => { fireEvent.submit(op.querySelector("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", {
        ops: [{ kind: "buy", account_id: "pea", date: "2026-09-15", position_id: camille.positions[0].id, shares: 1, price: 500, deposit: 0, paid: true }],
        expectedCash: 130,
      }],
    ]);
  });

  it("Achat : pas avant le début de l'historique des parts (3 janvier 2025)", () => {
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    const op = screen.getByRole("dialog", { name: "Opération" });
    fireEvent.click(within(op).getByRole("tab", { name: "Vente" }));
    const date = within(op).getByLabelText(/^Date/);
    expect(date).toHaveAttribute("min", "2025-01-03");
    fireEvent.change(date, { target: { value: "2024-12-31" } });
    expect(date).toHaveAttribute("aria-invalid", "true");
  });

  it("espèces vues périmées (409) : message court, la feuille reste ouverte", async () => {
    invokeMock.mockRejectedValueOnce(new ApiError(409, "Les espèces de ce compte ont changé entre-temps : recharge puis recommence."));
    renderAt("pea");
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    const op = screen.getByRole("dialog", { name: "Opération" });
    fireEvent.change(within(op).getByLabelText("Montant versé"), { target: { value: "10" } });
    await act(async () => { fireEvent.submit(op.querySelector("form")!); });
    expect(within(op).getByRole("alert")).toHaveTextContent("Le solde a changé entre-temps, recharge la page.");
    expect(reload).not.toHaveBeenCalled();
  });

  it("Corriger une ligne : parts, PRU et classe d'actif en une requête", async () => {
    renderAt("pea");
    fireEvent.click(screen.getByRole("row", { name: /CW8\.PA : détail et actions/ }));
    const sheet = screen.getByRole("dialog", { name: "CW8.PA" });
    // L'ouverture lit l'ISIN de la ligne : une lecture, pas le geste mesuré.
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("get_isin", { ticker: "CW8.PA" }));
    invokeMock.mockClear();
    fireEvent.click(within(sheet).getByRole("button", { name: "Corriger" }));
    fireEvent.change(within(sheet).getByLabelText("Parts"), { target: { value: "26" } });
    fireEvent.change(within(sheet).getByLabelText("Classe d'actifs"), { target: { value: "bonds" } });
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", { ops: [{ kind: "position_fix", position_id: camille.positions[0].id, shares: 26, avg_cost: 468, asset_class: "bonds" }] }],
    ]);
  });
});

describe("Fiche compte — journal modifiable", () => {
  // Un versement enregistré par le serveur (format 2) : saisie liée à son opération.
  const opEntry: Entry = { id: "e-op", account_id: "pea", date: "2026-10-20", contribution: 100, balance: 230, deductible: false, operation_id: "op-dep" };
  const record: OperationRecord = {
    id: "op-dep", kind: "deposit", date: "2026-10-20", account_id: "pea",
    request: { kind: "deposit", account_id: "pea", date: "2026-10-20", amount: 100, deductible: false },
    effects: [{ type: "entry", entry_id: "e-op" }], created_at: "2026-10-20T09:00:00Z", modified_at: "2026-10-20T09:00:00Z",
  };
  const withOp = (): DashboardData => ({ ...camille, entries: [...camille.entries, opEntry], operations: [record] });

  it("une opération enregistrée se modifie : feuille pré-remplie, une requête PUT", async () => {
    app = appFrom(withOp());
    renderAt("pea");
    openJournal();
    const row = screen.getAllByTestId("op-row")[0];
    expect(flat(row.textContent)).toMatch(/20 oct\. 2026.*Versement.*\+100,00/);
    fireEvent.click(row);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Versement" })).getByRole("button", { name: "Modifier" }));
    const edit = screen.getByRole("dialog", { name: "Modifier le versement" });
    expect(within(edit).queryByRole("tab")).toBeNull();
    const input = within(edit).getByLabelText("Montant versé") as HTMLInputElement;
    expect(input.value).toBe("100");
    expect((within(edit).getByLabelText(/^Date/) as HTMLInputElement).value).toBe("2026-10-20");
    fireEvent.change(input, { target: { value: "150" } });
    await act(async () => { fireEvent.submit(edit.querySelector("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["update_operation", { operationId: "op-dep", op: { kind: "deposit", account_id: "pea", date: "2026-10-20", amount: 150, deductible: false }, expectedCash: 230 }],
    ]);
    expect(reload).toHaveBeenCalled();
  });

  it("une opération enregistrée se supprime d'une requête DELETE", async () => {
    app = appFrom(withOp());
    renderAt("pea");
    openJournal();
    fireEvent.click(screen.getAllByTestId("op-row")[0]);
    const dialog = screen.getByRole("dialog", { name: "Versement" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Supprimer l'opération" }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Confirmer la suppression" })); });
    expect(invokeMock.mock.calls).toEqual([["delete_operation", { operationId: "op-dep" }]]);
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it("une saisie ancienne reste supprimable par l'ancienne route, sans « Modifier »", () => {
    app = appFrom(withOp());
    renderAt("pea");
    openJournal();
    fireEvent.click(screen.getAllByTestId("op-row")[1]);
    const dialog = screen.getByRole("dialog", { name: "Versement" });
    expect(within(dialog).queryByRole("button", { name: "Modifier" })).toBeNull();
    expect(within(dialog).getByText(/Saisie ancienne/)).toBeInTheDocument();
  });

  it("en foyer, l'opération du titulaire se modifie chez lui (ids locaux)", async () => {
    const r = mergeProfiles([{ profileId: "camille", data: withOp() }, { profileId: "sam", data: sam }]);
    if (!r.ok) throw new Error("fusion");
    app = appFrom(r.data);
    renderAt("camille:pea", scope({ scope: { kind: "foyer", householdId: "foyer-demo" }, isFoyer: true, members: profiles }));
    openJournal();
    fireEvent.click(screen.getAllByTestId("op-row")[0]);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Versement" })).getByRole("button", { name: "Modifier" }));
    const edit = screen.getByRole("dialog", { name: "Modifier le versement" });
    await act(async () => { fireEvent.submit(edit.querySelector("form")!); });
    expect(invokeMock.mock.calls).toEqual([
      ["update_operation", { profileId: "camille", operationId: "op-dep", op: { kind: "deposit", account_id: "pea", date: "2026-10-20", amount: 100, deductible: false }, expectedCash: 230 }],
    ]);
  });
});

describe("Fiche compte — zones géographiques (stockées sur le serveur)", () => {
  const badge = (ticker: string) =>
    screen.getByText(ticker, { selector: ".geo-asset-ticker" }).parentElement!.querySelector("button")!;
  const pickEurope = async () => {
    const dialog = screen.getByRole("dialog", { name: /Zones/ });
    fireEvent.change(within(dialog).getByLabelText("Zone"), { target: { value: "Europe" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" })); });
  };
  afterEach(() => localStorage.clear());

  it("montre les zones du serveur et écrit celles du profil, lues par tous les appareils", async () => {
    app = { ...appFrom(camille), tickerZones: { "CW8.PA": [{ zone: "Japon", weight: 1 }] } } as typeof app;
    renderAt("pea");
    expect(badge("CW8.PA")).toHaveTextContent("Japon");
    expect(badge("AI.PA")).toHaveTextContent("Non classé");
    fireEvent.click(badge("AI.PA"));
    await pickEurope();
    expect(invokeMock).toHaveBeenCalledWith("set_ticker_zones", { profileId: "camille", ticker: "AI.PA", zones: [{ zone: "Europe", weight: 1 }] });
    expect(reload).toHaveBeenCalled();
  });

  it("en foyer, écrit chez le titulaire du compte", async () => {
    const r = mergeProfiles([
      { profileId: "camille", data: camille },
      { profileId: "sam", data: { ...sam, ticker_zones: { "VWCE.DE": [{ zone: "Europe", weight: 1 }] } } },
    ]);
    if (!r.ok) throw new Error("fusion");
    app = appFrom(r.data);
    renderAt("sam:cto", scope({ scope: { kind: "foyer", householdId: "foyer-demo" }, isFoyer: true, members: profiles }));
    expect(badge("VWCE.DE")).toHaveTextContent("Europe");
    fireEvent.click(badge("MC.PA"));
    await pickEurope();
    expect(invokeMock).toHaveBeenCalledWith("set_ticker_zones", { profileId: "sam", ticker: "MC.PA", zones: [{ zone: "Europe", weight: 1 }] });
  });

  it("les zones saisies sur l'appareil avant restent visibles jusqu'à leur reprise", async () => {
    localStorage.setItem("scrat:tickerGeoOverrides", JSON.stringify({ "AI.PA": [{ zone: "Japon", weight: 1 }] }));
    renderAt("pea");
    expect(badge("AI.PA")).toHaveTextContent("Japon");
    fireEvent.click(badge("AI.PA"));
    await pickEurope();
    expect(JSON.parse(localStorage.getItem("scrat:tickerGeoMigrated")!)).toContain("camille|AI.PA");
  });

  it("un échec d'écriture est dit, et les zones d'avant reviennent", async () => {
    invokeMock.mockRejectedValue(new Error("hors ligne"));
    renderAt("pea");
    fireEvent.click(badge("AI.PA"));
    await pickEurope();
    expect(reload).not.toHaveBeenCalled();
    await waitFor(() => expect(badge("AI.PA")).toHaveTextContent("Non classé"));
  });
});
