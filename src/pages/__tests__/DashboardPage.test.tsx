import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { DashboardData, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../utils/mergeProfiles";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";

// Foyer FICTIF de démo (Camille & Sam), mêmes chiffres que la maquette.
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const foyer = (() => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();
const PROFILES: Profile[] = [
  { id: "camille", name: "Camille", color: "#8b5cf6" },
  { id: "sam", name: "Sam", color: "#06b6d4" },
];

const reload = vi.fn().mockResolvedValue({ accounts: [], projection: null });

/** Les données brutes d'une personne, son projet Patrimoine épinglé (l'ancienne cible convertie). */
const pinnedWealth = (d: DashboardData, amount: number, month: string): DashboardData => ({
  ...d,
  projects: [{
    id: "objectif-patrimoine", label: "Objectif patrimoine", kind: "net_worth", amount, month, shared: false, keeps_value: true,
    status: "active", done_at: null, modified_at: "2026-11-01T00:00:00Z",
  }],
  project_parts: [], project_reserve: 0, pinned_project: { project_profile_id: null, project_id: "objectif-patrimoine" },
});

function appData(d: DashboardData, over: Record<string, unknown> = {}) {
  return {
    profiles: PROFILES,
    currentProfile: "camille",
    everLoaded: true,
    loading: false,
    accounts: d.accounts,
    entries: d.entries,
    history: d.history,
    accountHistory: d.account_history,
    properties: d.properties,
    propertyUpdates: d.property_updates,
    netWorth: d.net_worth,
    projection: d.projection,
    periodPerf: d.period_perf,
    allocation: d.allocation ?? null,
    envelopeSummaries: d.envelope_summaries,
    maturities: d.maturities,
    ceilingStatus: d.ceiling_status,
    taxSavings: d.tax_savings,
    households: d.households,
    allPositions: d.positions,
    snapshots: d.snapshots,
    currency: "EUR",
    reload,
    ...over,
  };
}

let mockAppData: ReturnType<typeof appData> = appData(foyer);
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockAppData }));

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let phone = false;
vi.mock("../../platform", async (orig) => ({ ...(await orig<typeof import("../../platform")>()), useIsPhone: () => phone }));

import { DashboardPage } from "../DashboardPage";
import { resetSeenInsights } from "../../utils/seenInsights";

const setScope = vi.fn().mockResolvedValue(undefined);
function scopeValue(kind: "foyer" | "camille"): ScopeValue {
  const foyerScope = kind === "foyer";
  return {
    scope: foyerScope ? { kind: "foyer", householdId: "foyer-demo" } : { kind: "profile", id: "camille" },
    isFoyer: foyerScope,
    household: foyerScope ? foyer.households[0] : null,
    members: foyerScope ? PROFILES : [PROFILES[0]],
    foyers: foyer.households,
    setScope,
    summaries: { camille: { net: camille.net_worth.total, accounts: 5, propertyKeys: [] }, sam: { net: sam.net_worth.total, accounts: 5, propertyKeys: [] } },
    loadSummaries: vi.fn(), forgetSummaries: vi.fn(),
    chooserOpen: false,
    openChooser: vi.fn(),
    closeChooser: vi.fn(),
  };
}

function Where() {
  const { pathname, hash } = useLocation();
  return <p data-testid="where">{pathname + hash}</p>;
}

function renderHome(kind: "foyer" | "camille" = "foyer") {
  return render(
    <MemoryRouter>
      <PrivacyProvider>
        <ScopeContext.Provider value={scopeValue(kind)}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </ScopeContext.Provider>
      </PrivacyProvider>
    </MemoryRouter>,
  );
}

/** Appels hors lecture des alertes vues (relue à chaque arrivée sur l'accueil). */
const dataCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd !== "get_seen_insights");

// <Money> isole le « € » dans son propre span : on remet l'espace pour lire le texte.
const norm = (s: string | null | undefined) => (s ?? "").replace(/[\u202f\u00a0]/g, " ").replace(/(\d)€/g, "$1 €");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T12:00:00"));
  localStorage.clear();
  resetSeenInsights();
  reload.mockClear();
  setScope.mockClear();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: { profileId?: string }) =>
    cmd === "get_all_data" ? (args?.profileId === "sam" ? sam : camille) : null,
  );
  phone = false;
  mockAppData = appData(foyer);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Accueil — héros", () => {
  it("salue le foyer et affiche le patrimoine du foyer", () => {
    renderHome();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Bonjour Camille & Sam");
    expect(screen.getByText("Patrimoine du foyer")).toBeInTheDocument();
    expect(screen.queryByText(/patrimoine net/i)).toBeNull();
    const hero = document.querySelector('[data-tour="dashboard-perf"]')!;
    expect(norm(hero.textContent)).toContain("251 141");
  });

  it("la variation de l'année est neutre et décomposée par nature, le prêt remboursé à part (règle n° 1)", () => {
    renderHome();
    const hero = document.querySelector('[data-tour="dashboard-perf"]') as HTMLElement;
    expect(screen.getByRole("tab", { name: "2026" })).toHaveAttribute("aria-selected", "true");
    // Compteur à rouleaux : le texte lisible est dans .odo-text, le symbole à part.
    expect(norm(hero.querySelector(".nwh-delta-num .odo-text")?.textContent)).toBe("+48 926");
    expect(hero.querySelector(".nwh-delta-num .cur")?.textContent).toBe("€");
    expect(hero.querySelector(".nwh-delta-num.money-pos")).toBeNull();
    expect(within(hero).getByText("depuis le 1er janvier 2026")).toBeInTheDocument();
    const legend = norm(hero.querySelector(".ui-legend")?.textContent);
    expect(legend).toContain("Épargne14 544 €");
    expect(legend).toContain("Prêt6 210 €");
    expect(legend).toContain("Ajouts16 853 €");
    expect(legend).toContain("Valorisation+11 319 €");
  });

  it("lecture au doigt : le grand chiffre et la barre suivent la date pointée, puis reviennent", () => {
    renderHome();
    const hero = document.querySelector('[data-tour="dashboard-perf"]') as HTMLElement;
    const big = () => norm(hero.querySelector(".nwh-num .odo-text")?.textContent);
    const label = () => norm(hero.querySelector(".label-micro")?.textContent);
    const today = big();
    const plot = screen.getByRole("group", { name: /Évolution du patrimoine/ });
    fireEvent.keyDown(plot, { key: "End" });
    fireEvent.keyDown(plot, { key: "PageDown" });
    fireEvent.keyDown(plot, { key: "PageDown" });
    expect(big()).not.toBe(today);
    expect(label()).toMatch(/Patrimoine du foyer · \d{1,2}(er)? \S+ 2026/);
    // Pas de bulle : le héros porte les valeurs.
    expect(document.querySelector(".apc-tip")).toBeNull();
    fireEvent.keyDown(plot, { key: "Escape" });
    expect(big()).toBe(today);
    expect(label()).toBe("Patrimoine du foyer");
  });

  it("pas de phrase récit sous le chiffre : le récit vit dans le récap du point", () => {
    renderHome();
    const hero = document.querySelector('[data-tour="dashboard-perf"]') as HTMLElement;
    expect(hero.textContent).not.toMatch(/Depuis ton point/);
    expect(document.querySelector(".ui-narrative")).toBeNull();
  });

  it("change de période : variation, rendement et libellés suivent, le choix est mémorisé", () => {
    renderHome();
    fireEvent.click(screen.getByRole("tab", { name: "Tout" }));
    const hero = document.querySelector('[data-tour="dashboard-perf"]') as HTMLElement;
    expect(within(hero).getByText("depuis le 3 janvier 2025")).toBeInTheDocument();
    expect(localStorage.getItem("scrat.home.period")).toBe("Tout");
    // Le rendement dit toujours sa période réelle, jamais « depuis l'origine ».
    // À l'ordinateur, le rendement vit dans le détail de la valorisation.
    expect(document.querySelector(".vd .ui-perf")?.textContent).toMatch(/depuis le \d/);
    expect(hero.textContent).not.toMatch(/origine/);
  });

  it("remplace la bascule Brut/Net* par un lien explicite vers la fiscalité", () => {
    renderHome();
    expect(screen.queryByRole("button", { name: /Net\*/ })).toBeNull();
    const link = screen.getByRole("link", { name: /Net de sortie/ });
    expect(norm(link.textContent)).toMatch(/Net de sortie 247 342 € · après 3 798 € d'impôt/);
    expect(link.textContent).not.toMatch(/latent|estimé/);
    fireEvent.click(link);
    // La carte de l'impôt latent, pas le haut de la page.
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/fiscalite#sortie$/);
  });

  it("sans impôt latent, pas de lien de net de sortie", () => {
    mockAppData = appData(foyer, { netWorth: { ...foyer.net_worth, latent_exit_tax: 0 } });
    renderHome();
    expect(screen.queryByRole("link", { name: /Net de sortie/ })).toBeNull();
  });

  it("masque tous les montants en mode confidentialité, axe de la courbe compris", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    renderHome();
    const hero = document.querySelector('[data-tour="dashboard-perf"]') as HTMLElement;
    expect(hero.textContent).not.toMatch(/251/);
    expect(hero.textContent).toContain("••••");
    expect(document.querySelector(".apc-y")).toBeNull();
  });
});

describe("Accueil — cartes", () => {
  it("la cascade s'ouvre au toucher de la barre et reprend les mêmes totaux", () => {
    renderHome();
    fireEvent.click(screen.getByRole("button", { name: "Voir d'où vient la variation" }));
    const card = screen.getByRole("dialog");
    expect(norm(within(card).getByRole("heading", { level: 2 }).textContent)).toBe("D'où vient la hausse de 2026 ?");
    expect(within(card).getByText("Comptes ajoutés")).toBeInTheDocument();
    expect(within(card).getByText("LDDS de Camille, LEP de Sam")).toBeInTheDocument();
    expect(norm(card.textContent)).toContain("+48 926 €");
    expect(card.querySelector(".gb-foot")).toBeNull();
  });

  it("le détail de la valorisation reprend la part « Valorisation » de la barre, source par source", () => {
    renderHome();
    const vd = document.querySelector(".vd") as HTMLElement;
    const legend = norm(document.querySelector('[data-tour="dashboard-perf"] .ui-legend')?.textContent);
    const total = norm(vd.querySelector(".vd-total")?.textContent);
    expect(legend).toContain(`Valorisation${total}`);
    expect(within(vd).getByText("Marchés")).toBeInTheDocument();
  });

  it("la mosaïque montre chaque compte et bien, avec son titulaire, et mène à sa fiche", () => {
    renderHome();
    const mz = screen.getByRole("region", { name: "Répartition du patrimoine" });
    const tiles = [...mz.querySelectorAll<HTMLAnchorElement>("a.mz-tile")];
    expect(tiles.length).toBeGreaterThan(5);
    const pea = tiles.find((t) => /^PEA/.test(t.getAttribute("aria-label") ?? ""))!;
    expect(pea.getAttribute("aria-label")).toMatch(/, C : \d/);
    expect(pea.getAttribute("href")).toMatch(/patrimoine/);
  });

  it("une tuile de la mosaïque ouvre une feuille ; la page recule ; la feuille mène à la fiche", () => {
    const root = document.createElement("div");
    root.id = "root";
    document.body.appendChild(root);
    try {
      renderHome();
      const mz = screen.getByRole("region", { name: "Répartition du patrimoine" });
      const pea = [...mz.querySelectorAll<HTMLAnchorElement>("a.mz-tile")].find((t) => /^PEA/.test(t.getAttribute("aria-label") ?? ""))!;
      fireEvent.click(pea);
      const sheet = screen.getByRole("dialog");
      expect(within(sheet).getByRole("heading", { level: 2 }).textContent).toMatch(/^PEA/);
      expect(root.classList.contains("is-receded")).toBe(true);
      fireEvent.click(within(sheet).getByRole("link", { name: /Ouvrir la fiche/ }));
      expect(screen.getByTestId("where").textContent).toMatch(/patrimoine/);
      expect(root.classList.contains("is-receded")).toBe(false);
    } finally {
      root.remove();
    }
  });

  it("le bloc du point compte les relevés à faire et mène à /point", () => {
    renderHome();
    expect(screen.getByRole("heading", { name: "Point de novembre 2026" })).toBeInTheDocument();
    expect(screen.getByText("11 relevés à faire")).toBeInTheDocument();
    expect(screen.queryByText("10 comptes · 1 bien")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    expect(screen.getByTestId("where")).toHaveTextContent("/point");
  });

  it("« À surveiller » : au plus 4 éléments ; « Tout voir » ouvre toutes les alertes sur l'Accueil", () => {
    renderHome();
    const card = document.querySelector(".home-watch") as HTMLElement;
    const shown = card.querySelectorAll(".ui-insights > li").length;
    expect(shown).toBeLessThanOrEqual(4);
    expect(within(card).getByText(/LEP de Sam : plafond atteint/)).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: /Tout voir/ }));
    const sheet = screen.getByRole("dialog", { name: "À surveiller" });
    expect(sheet.querySelectorAll(".ui-insights > li").length).toBeGreaterThanOrEqual(shown);
    // On reste sur l'Accueil.
    expect(screen.queryByTestId("where")).toBeNull();
  });

  it("« N infos à compléter » ouvre la feuille « À compléter », une ligne par champ", () => {
    mockAppData = appData(foyer, {
      maturities: foyer.maturities.map((m) => (m.account_id === "camille:pea" ? { ...m, needs_opening_date: true } : m)),
    });
    render(
      <MemoryRouter initialEntries={["/?a-completer"]}>
        <PrivacyProvider>
          <ScopeContext.Provider value={scopeValue("foyer")}>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="*" element={<Where />} />
            </Routes>
          </ScopeContext.Provider>
        </PrivacyProvider>
      </MemoryRouter>,
    );
    const card = document.querySelector(".home-watch") as HTMLElement;
    expect(within(card).getByText("2 infos à compléter")).toBeInTheDocument();
    const sheet = screen.getByRole("dialog", { name: "À compléter" });
    const links = within(sheet).getAllByRole("link");
    expect(links.map((l) => norm(l.textContent))).toEqual([
      expect.stringMatching(/PEA Bourse Direct de Camille : date d'ouverture à compléter/),
      expect.stringMatching(/de Sam : date d'adhésion à compléter/),
    ]);
    expect(links[0]).toHaveAttribute("href", "/patrimoine/camille:pea?action=modifier&champ=ouverture");
  });

  it("depuis « Tout voir », « N infos à compléter » remplace la feuille au lieu de s'empiler", async () => {
    mockAppData = appData(foyer, {
      maturities: foyer.maturities.map((m) => (m.account_id === "camille:pea" ? { ...m, needs_opening_date: true } : m)),
    });
    renderHome();
    const card = document.querySelector(".home-watch") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: /Tout voir/ }));
    const all = screen.getByRole("dialog", { name: "À surveiller" });
    fireEvent.click(within(all).getByText("2 infos à compléter"));
    expect(await screen.findByRole("dialog", { name: "À compléter" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "À surveiller" })).toBeNull();
  });

  it("« Tout voir » au téléphone : la même feuille, alertes déjà vues comprises", async () => {
    phone = true;
    invokeMock.mockImplementation(async (cmd: string, args?: { profileId?: string }) => {
      if (cmd === "get_seen_insights") return { seen: { "ceiling-full:sam:lep": "2026-11-01" } };
      return cmd === "get_all_data" ? (args?.profileId === "sam" ? sam : camille) : null;
    });
    renderHome();
    await waitFor(() => expect(screen.queryByText(/LEP de Sam : plafond atteint/)).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Tout voir/ }));
    expect(within(screen.getByRole("dialog", { name: "À surveiller" })).getByText(/LEP de Sam : plafond atteint/)).toBeInTheDocument();
  });

  it("« À surveiller » : une alerte déjà ouverte quitte l'accueil, la suivante prend sa place ; en ouvrir une la note vue", async () => {
    invokeMock.mockImplementation(async (cmd: string, args?: { profileId?: string; add?: string[] }) => {
      if (cmd === "get_seen_insights") return { seen: { "ceiling-full:sam:lep": "2026-11-01" } };
      if (cmd === "mark_insights_seen") return { seen: { "ceiling-full:sam:lep": "2026-11-01", [args!.add![0]]: "2026-11-11" } };
      return cmd === "get_all_data" ? (args?.profileId === "sam" ? sam : camille) : null;
    });
    renderHome();
    const card = document.querySelector(".home-watch") as HTMLElement;
    await waitFor(() => expect(within(card).queryByText(/LEP de Sam : plafond atteint/)).not.toBeInTheDocument());
    // L'action attendue reste (tri du 03/12/2026 : plus de soldes anciens, l'échéance
    // de l'assurance-vie n'arrive qu'à 3 mois).
    expect(within(card).getByText(/date d'adhésion à compléter/)).toBeInTheDocument();
  });

  it("la répartition liste les groupes d'enveloppes et bascule sur les classes d'actifs", () => {
    renderHome();
    const card = document.querySelector(".alloc") as HTMLElement;
    const rows = [...card.querySelectorAll(".alloc-row")].map((r) => norm(r.textContent));
    expect(rows[0]).toMatch(/^Immobilier122 990 €49,0 %$/);
    expect(rows).toHaveLength(6);
    expect(card.querySelector(".alloc-row")).toHaveAttribute("href", "/patrimoine?groupe=immo");
    fireEvent.click(within(card).getByRole("tab", { name: "Classes d'actifs" }));
    expect(within(card).getByText("Actions")).toBeInTheDocument();
    expect(within(card).getByText("À classer")).toBeInTheDocument();
    // En foyer, classer demande d'abord le profil.
    expect(within(card).queryByLabelText(/^Classer /)).toBeNull();
    expect(within(card).getAllByRole("button", { name: "Choisir le profil" }).length).toBeGreaterThan(0);
  });

  it("en foyer, le projet épinglé de chacun et la date commune « Ensemble », sans relire personne", async () => {
    mockAppData = appData(foyer, {
      scopeParts: [{ profileId: "camille", data: pinnedWealth(camille, 250_000, "2032-12") }, { profileId: "sam", data: pinnedWealth(sam, 200_000, "2033-12") }],
    });
    renderHome();
    const card = document.querySelector(".goals") as HTMLElement;
    const rows = [...card.querySelectorAll(".goal")].map((r) => norm(r.textContent));
    expect(rows).toHaveLength(2);
    // Chiffre de tête, puis la barre : patrimoine durable d'aujourd'hui sur le montant.
    expect(rows[0]).toMatch(/^CCamilleObjectif patrimoine(Ça passe \+|Il manque )[\d ,]+ ?[kM]€[\d ,]+ ?[kM]€ sur 250 ?k€$/);
    expect(rows[1]).toMatch(/^SSamObjectif patrimoine(Ça passe \+|Il manque )[\d ,]+ ?[kM]€[\d ,]+ ?[kM]€ sur 200 ?k€$/);
    expect(card.querySelectorAll('[role="progressbar"]')).toHaveLength(2);
    expect(norm(card.querySelector(".goals-sum")?.textContent)).toMatch(/^Ensemble : 450 ?k€ · (possible en \S+ \d{4}|—)$/);
    expect(card.textContent).not.toMatch(/long terme/i);
    expect(dataCalls().filter(([cmd]) => cmd === "get_all_data")).toEqual([]);
    expect(within(card).getByRole("link", { name: /Tout voir/ })).toHaveAttribute("href", "/objectifs");
  });

  it("personne n'a de projet épinglé : pas de carte", () => {
    mockAppData = appData(foyer, { scopeParts: [{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }] });
    renderHome();
    expect(document.querySelector(".goals")).toBeNull();
  });

  it("n'affiche plus d'objectif annuel (un seul chiffre d'objectif : le long terme)", () => {
    renderHome();
    expect(screen.queryByText(/objectif annuel/i)).toBeNull();
  });
});

describe("Accueil — périmètre profil", () => {
  it("salue le profil, son projet épinglé, sans lecture d'un autre profil", () => {
    mockAppData = appData(camille, { scopeParts: [{ profileId: "camille", data: pinnedWealth(camille, 250_000, "2032-12") }] });
    renderHome("camille");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Bonjour Camille");
    const hero = document.querySelector('[data-tour="dashboard-perf"]') as HTMLElement;
    expect(within(hero).getAllByText("Patrimoine")[0]).toHaveClass("label-micro");
    const card = document.querySelector(".goals") as HTMLElement;
    expect(within(card).getByText("Objectif patrimoine")).toBeInTheDocument();
    expect(card.querySelector(".goals-sum")).toBeNull();
    // Les cours suivis (get_candles) se lisent avec les données du profil ; aucun autre profil.
    expect(dataCalls().filter(([cmd]) => cmd === "get_all_data")).toEqual([]);
  });

  it("classe un avoir sans classe directement", async () => {
    mockAppData = appData(sam, { currentProfile: "sam" });
    render(
      <MemoryRouter>
        <ScopeContext.Provider value={{ ...scopeValue("camille"), scope: { kind: "profile", id: "sam" }, members: [PROFILES[1]] }}>
          <DashboardPage />
        </ScopeContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Classes d'actifs" }));
    fireEvent.change(screen.getByLabelText("Classer PEE Amundi"), { target: { value: "funds_euro" } });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "pee", assetClass: "funds_euro" }),
    );
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });
});

describe("Accueil — à confirmer", () => {
  const due = [{
    plan_id: "dca", account_id: "pea", kind: "buy" as const, date: "2026-11-05", amount: 750,
    proposal: { position_id: camille.positions[0].id, price: 711.81, price_date: "2026-11-05", shares: 1, fees: 1.9, cost: 713.71, remainder: 36.29 },
  }];

  it("sans échéance due : pas de carte", () => {
    mockAppData = appData(camille);
    renderHome("camille");
    expect(screen.queryByRole("heading", { name: /À confirmer/ })).toBeNull();
  });

  it("une échéance due : la carte, et Confirmer envoie une requête puis relit", async () => {
    mockAppData = appData(camille, { dueOccurrences: due, plans: [] });
    renderHome("camille");
    const card = screen.getByRole("heading", { name: /À confirmer/ }).closest("section")!;
    fireEvent.click(within(card).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(dataCalls()).toHaveLength(1);
    expect(invokeMock).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "dca", date: "2026-11-05", overrides: { price: 711.81, shares: 1, fees: 1.9 } });
  });
});

describe("Accueil — point fait", () => {
  // Chaque compte et chaque bien relevés ce mois-ci : plus rien à faire.
  const pointed = (d: DashboardData): DashboardData => ({
    ...d,
    entries: [
      ...d.entries,
      ...d.accounts.map((a, i) => ({ ...d.entries[0], id: `nov-${i}`, account_id: a.id, date: "2026-11-05", contribution: 0 })),
    ],
    property_updates: [
      ...d.property_updates,
      ...d.properties.map((p, i) => ({ ...d.property_updates[0], id: `nov-p-${i}`, property_id: p.id, date: "2026-11-05" })),
    ],
  });

  it("ni carte du point ni colonne vide : le détail de la valorisation prend la largeur", () => {
    mockAppData = appData(pointed(camille));
    const { container } = renderHome("camille");
    expect(screen.queryByRole("heading", { name: /Point de novembre/ })).toBeNull();
    expect(screen.queryByText(/fait$/)).toBeNull();
    expect(container.querySelector(".ui-stack:empty")).toBeNull();
    expect(container.querySelector(".vd")).toHaveClass("ui-span-12");
  });
});

describe("Accueil — abonnements", () => {
  it("ne sont pas sur l'Accueil, même saisis", () => {
    mockAppData = appData(foyer, { subscriptions: [{ id: "camille:box", label: "Box", amount: 40, every_months: 1, debit_date: "2026-11-05", shared: true, modified_at: "2026-11-01T00:00:00Z" }] });
    renderHome();
    expect(screen.queryByRole("link", { name: /^Abonnements/ })).toBeNull();
    phone = true;
    renderHome();
    expect(screen.queryByRole("link", { name: /^Abonnements/ })).toBeNull();
  });
});

describe("Accueil — ajouter un compte", () => {
  it("en foyer, propose les types sans changer de profil", () => {
    renderHome();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un compte" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Livret ou épargne réglementée/ }));
    expect(setScope).not.toHaveBeenCalled();
    expect(within(screen.getByRole("dialog", { name: "Nouveau compte" })).getByRole("tab", { name: "Sam" })).toBeInTheDocument();
  });

  it("en profil, propose les types de compte", () => {
    mockAppData = appData(camille);
    renderHome("camille");
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un compte" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /Livret ou épargne réglementée/ })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: /Importer un CSV/ })).toBeInTheDocument();
  });
});

describe("Accueil — états vides et téléphone", () => {
  it("nouvel utilisateur : invitation à ajouter un compte ou importer un CSV", () => {
    mockAppData = appData(camille, {
      accounts: [], entries: [], history: [], accountHistory: {}, properties: [], propertyUpdates: [],
      netWorth: { total: 0, total_savings: 0, total_equity: 0, latent_exit_tax: 0, properties: [] },
      periodPerf: null, allocation: null, envelopeSummaries: [], maturities: [],
    });
    renderHome("camille");
    expect(screen.getByText("Commence par ajouter un compte")).toBeInTheDocument();
    expect(screen.queryByText("Patrimoine", { selector: ".label-micro" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Tout" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Importer un CSV" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/reglages#donnees$/);
  });

  it("démarrage (serveur pas encore lu) : la silhouette de l'Accueil, jamais l'invitation du nouvel utilisateur", () => {
    mockAppData = appData(camille, {
      everLoaded: false, loading: false, booting: true,
      accounts: [], entries: [], history: [], accountHistory: {}, properties: [], propertyUpdates: [],
    });
    const { container } = renderHome("camille");
    expect(screen.queryByText("Commence par ajouter un compte")).toBeNull();
    const sk = container.querySelector(".home[aria-busy='true']");
    expect(sk).not.toBeNull();
    // Même ordre que la page : la date en tête, le héros, puis la mosaïque.
    const order = [...sk!.querySelectorAll(".home-head, .home-skeleton, .home-sk-mosaic")].map((e) => e.className);
    expect(order).toEqual([expect.stringMatching(/home-head/), expect.stringMatching(/home-skeleton/), expect.stringMatching(/home-sk-mosaic/)]);
    expect(norm(sk!.textContent)).toMatch(/2026/);
  });

  it("démarrage au téléphone : le chiffre à même le fond, la carte de la courbe, la mosaïque ; ni en-tête ni carte en halo", () => {
    phone = true;
    mockAppData = appData(camille, { everLoaded: false, loading: true, booting: true, accounts: [], properties: [] });
    const { container } = renderHome("camille");
    const sk = container.querySelector(".home--phone[aria-busy='true']");
    expect(sk).not.toBeNull();
    expect(sk!.querySelector(".home-head")).toBeNull();
    expect(sk!.querySelector(".home-sk-hero + .home-skeleton + .home-sk-mosaic")).not.toBeNull();
    expect(sk!.querySelector(".ui-card--hero")).toBeNull();
  });

  it("historique trop court : la courbe laisse place à une invitation", () => {
    mockAppData = appData(camille, { history: camille.history.slice(-1) });
    renderHome("camille");
    expect(screen.getByText("Fais ton premier point pour voir ta courbe")).toBeInTheDocument();
  });

  it("téléphone : sections titrées, cascade dans une feuille au toucher de la barre", () => {
    phone = true;
    renderHome();
    expect(screen.queryByRole("heading", { level: 1, name: /Bonjour/ })).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: /À surveiller/ })).toBeInTheDocument();
    expect(document.querySelectorAll(".home-watch .ui-insights > li").length).toBeLessThanOrEqual(3);
    expect(document.querySelector(".gb-card")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Voir d'où vient la variation" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Comptes ajoutés")).toBeInTheDocument();
  });
});
