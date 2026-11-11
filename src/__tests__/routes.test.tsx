import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, useLocation } from "react-router-dom";
import { ScopeContext, type ScopeValue } from "../ScopeContext";

// Le shell et les pages sont remplacés par des sondes : on teste le routage.
vi.mock("../components/AppShell", () => ({
  AppShell: () => {
    const loc = useLocation();
    return <><output data-testid="loc">{loc.pathname + loc.search}</output><Outlet /></>;
  },
}));
vi.mock("../pages/DashboardPage", () => ({ DashboardPage: () => <p>accueil</p> }));
vi.mock("../pages/PatrimoinePage", () => ({ PatrimoinePage: () => <p>patrimoine</p> }));
vi.mock("../pages/PropertyDetailPage", () => ({ PropertyDetailPage: () => <p>fiche bien</p> }));
vi.mock("../pages/ComptesDetailPage", () => ({ ComptesDetailPage: () => <p>fiche compte</p> }));
vi.mock("../pages/FiscalitePage", () => ({ FiscalitePage: () => <p>fiscalité</p> }));
vi.mock("../pages/ObjectifsPage", () => ({ ObjectifsPage: () => <p>objectifs</p> }));
vi.mock("../pages/FaireLePointPage", () => ({ FaireLePointPage: () => <p>point</p> }));
vi.mock("../pages/SettingsPage", () => ({ SettingsPage: () => <p>réglages</p> }));

const appData = {
  everLoaded: true,
  accounts: [{ id: "pea" }],
  currentProfile: "camille",
  profiles: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
};
vi.mock("../AppDataContext", () => ({ useAppData: () => appData }));

import { AppRoutes } from "../App";

function scope(over: Partial<ScopeValue> = {}): ScopeValue {
  return {
    scope: { kind: "profile", id: "camille" }, isFoyer: false, household: null,
    members: [{ id: "camille", name: "Camille", color: "" }], foyers: [],
    setScope: vi.fn().mockResolvedValue(undefined), summaries: {}, loadSummaries: vi.fn(),
    chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
    ...over,
  };
}

function renderAt(path: string, s: ScopeValue = scope()) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ScopeContext.Provider value={s}>
        <AppRoutes />
      </ScopeContext.Provider>
    </MemoryRouter>,
  );
}
const loc = () => screen.getByTestId("loc").textContent;

beforeEach(() => {
  appData.everLoaded = true;
  appData.accounts = [{ id: "pea" }];
});

describe("routes de la refonte", () => {
  it.each([
    ["/", "accueil"],
    ["/patrimoine?groupe=livrets", "patrimoine"],
    ["/patrimoine/pea", "fiche compte"],
    ["/fiscalite", "fiscalité"],
    ["/objectifs", "objectifs"],
    ["/point", "point"],
    ["/reglages", "réglages"],
  ])("%s → %s", (path, text) => {
    renderAt(path);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(loc()).toBe(path);
  });

  it.each([
    ["/investissements", "/patrimoine?groupe=bourse"],
    ["/livrets", "/patrimoine?groupe=livrets"],
    ["/crypto", "/patrimoine?groupe=crypto"],
    ["/immobilier", "/patrimoine?groupe=immo"],
    ["/comptes/pea", "/patrimoine/pea"],
    ["/comptes", "/patrimoine"],
    ["/settings", "/reglages"],
    ["/badges", "/objectifs"],
    ["/nimporte-quoi", "/"],
  ])("ancienne adresse %s → %s", (from, to) => {
    renderAt(from);
    expect(loc()).toBe(to);
  });
});

describe("lien profond (ux-m00)", () => {
  it("fiche compte : avant le 1er chargement, ni rendu ni redirection", () => {
    appData.everLoaded = false;
    appData.accounts = [];
    renderAt("/patrimoine/pea");
    expect(loc()).toBe("/patrimoine/pea");
    expect(screen.queryByText("fiche compte")).toBeNull();
    expect(screen.getByLabelText("Chargement")).toBeInTheDocument();
  });

  it("/comptes/:id d'un favori : redirigé tout de suite, puis attend les données", () => {
    appData.everLoaded = false;
    appData.accounts = [];
    renderAt("/comptes/pea");
    expect(loc()).toBe("/patrimoine/pea");
    expect(screen.getByLabelText("Chargement")).toBeInTheDocument();
  });

  it("fiche bien : attend les données", () => {
    appData.everLoaded = false;
    renderAt("/patrimoine/biens/b1");
    expect(screen.queryByText("fiche bien")).toBeNull();
    expect(loc()).toBe("/patrimoine/biens/b1");
  });
});

describe("gardes de périmètre (transitoires)", () => {
  const foyer = () => scope({
    scope: { kind: "foyer", householdId: "f" }, isFoyer: true,
    members: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
  });

  it("en profil, /patrimoine/camille:pea redevient /patrimoine/pea", () => {
    renderAt("/patrimoine/camille:pea");
    expect(loc()).toBe("/patrimoine/pea");
    expect(screen.getByText("fiche compte")).toBeInTheDocument();
  });

  it("en foyer, la fiche compte s'ouvre telle quelle (elle sait lire le foyer)", () => {
    appData.accounts = [{ id: "camille:pea" }, { id: "sam:cto" }];
    renderAt("/patrimoine/sam:cto", foyer());
    expect(screen.getByText("fiche compte")).toBeInTheDocument();
    expect(loc()).toBe("/patrimoine/sam:cto");
  });

  it("en foyer, un lien brut vers un compte est réécrit vers son titulaire", () => {
    appData.accounts = [{ id: "camille:pea" }, { id: "sam:cto" }];
    renderAt("/patrimoine/cto", foyer());
    expect(loc()).toBe("/patrimoine/sam:cto");
  });

  it("en foyer, objectifs : choisir le profil", () => {
    renderAt("/objectifs", foyer());
    expect(screen.queryByText("objectifs")).toBeNull();
    expect(screen.getByRole("button", { name: "Ouvrir le profil de Camille" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ouvrir le profil de Sam" })).toBeInTheDocument();
  });

  it("en foyer, Patrimoine, Fiscalité et Réglages restent accessibles", () => {
    for (const [path, text] of [["/patrimoine", "patrimoine"], ["/fiscalite", "fiscalité"], ["/reglages", "réglages"]]) {
      const { unmount } = renderAt(path, foyer());
      expect(screen.getByText(text)).toBeInTheDocument();
      unmount();
    }
  });
});
