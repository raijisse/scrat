import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import type { Household, Profile } from "../../types";

const addProfile = vi.fn().mockResolvedValue(undefined);
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({ profiles: PROFILES, currency: "EUR", addProfile }),
}));

import { Sidebar } from "../Sidebar";
import { OWNER_ACCESS, setAccess } from "../../utils/access";

const PROFILES: Profile[] = [
  { id: "camille", name: "Camille", color: "" },
  { id: "sam", name: "Sam", color: "" },
];
const FOYER = {
  id: "f", label: "Foyer", parts: 2.5,
  declarants: [{ profile_id: "camille" }, { profile_id: "sam" }],
} as unknown as Household;

function scopeValue(over: Partial<ScopeValue> = {}): ScopeValue {
  return {
    scope: { kind: "foyer", householdId: "f" }, isFoyer: true, household: FOYER, members: PROFILES,
    foyers: [FOYER], setScope: vi.fn().mockResolvedValue(undefined),
    summaries: {
      camille: { net: 137491, accounts: 5, propertyKeys: ["appartement"] },
      sam: { net: 113650, accounts: 5, propertyKeys: ["appartement"] },
    },
    loadSummaries: vi.fn(), forgetSummaries: vi.fn(), chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
    ...over,
  };
}

function renderAt(path: string, scope: ScopeValue = scopeValue(), extra: Partial<{ pointCount: number; onSearchClick: () => void }> = {}) {
  const wrap = (ui: ReactNode) => (
    <MemoryRouter initialEntries={[path]}>
      <ScopeContext.Provider value={scope}>
        <Routes>
          <Route path="*" element={ui} />
        </Routes>
      </ScopeContext.Provider>
    </MemoryRouter>
  );
  return render(wrap(<Sidebar onSearchClick={extra.onSearchClick ?? (() => {})} pointCount={extra.pointCount ?? 0} />));
}

beforeEach(() => { localStorage.clear(); addProfile.mockClear(); });

describe("Sidebar", () => {
  it("Accueil en tête, Faire le point juste dessous, Réglages en pied — sans montant par section", () => {
    const { container } = renderAt("/");
    const nav = screen.getByRole("navigation", { name: "Navigation principale" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Accueil", "Faire le point", "Patrimoine", "Marchés", "Objectifs", "Fiscalité & foyer", "Abonnements",
    ]);
    expect(screen.getByRole("link", { name: "Réglages" })).toHaveAttribute("href", "/reglages");
    expect(container.querySelector(".num")).toBeNull();
  });

  it("lien de partage : pas de « Faire le point »", () => {
    setAccess({ owner: false, profileIds: ["camille"], householdId: null });
    try {
      renderAt("/");
      const nav = screen.getByRole("navigation", { name: "Navigation principale" });
      expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual([
        "Accueil", "Patrimoine", "Marchés", "Objectifs", "Fiscalité & foyer", "Abonnements",
      ]);
    } finally {
      setAccess(OWNER_ACCESS);
    }
  });

  it("la recherche est sur la ligne du logo, le profil en pied après Réglages", () => {
    const { container } = renderAt("/");
    expect(screen.getByRole("button", { name: "Rechercher" }).closest(".sb-brand")).not.toBeNull();
    const foot = container.querySelector(".sb-foot")!;
    const scope = within(foot as HTMLElement).getByRole("button", { name: /Périmètre/ });
    const settings = within(foot as HTMLElement).getByRole("link", { name: "Réglages" });
    expect(settings.compareDocumentPosition(scope) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("l'entrée active suit la route, sous-pages comprises", () => {
    renderAt("/patrimoine/camille:pea");
    expect(screen.getByRole("link", { name: "Patrimoine" })).toHaveClass("sb-link-on");
    expect(screen.getByRole("link", { name: "Accueil" })).not.toHaveClass("sb-link-on");
  });

  it("« Faire le point » porte le nombre d'éléments à mettre à jour", () => {
    renderAt("/", scopeValue(), { pointCount: 11 });
    const point = screen.getByRole("link", { name: "Faire le point, 11 à mettre à jour" });
    expect(point).toHaveAttribute("href", "/point");
    expect(point).toHaveTextContent("11");
  });

  it("sans rien à mettre à jour, pas de badge", () => {
    const { container } = renderAt("/", scopeValue(), { pointCount: 0 });
    expect(container.querySelector(".sb-badge")).toBeNull();
  });

  it("la recherche appelle onSearchClick", () => {
    const onSearchClick = vi.fn();
    renderAt("/", scopeValue(), { onSearchClick });
    fireEvent.click(screen.getByRole("button", { name: "Rechercher" }));
    expect(onSearchClick).toHaveBeenCalledTimes(1);
  });

  it("segment Clair / Sombre / Auto : bascule le thème", () => {
    renderAt("/");
    fireEvent.click(screen.getByRole("radio", { name: "Sombre" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    expect(screen.getByRole("radio", { name: "Sombre" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Clair" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
    fireEvent.click(screen.getByRole("radio", { name: "Auto" }));
    expect(localStorage.getItem("scrat-theme")).toBe("auto");
    expect(screen.getByRole("radio", { name: "Auto" })).toHaveAttribute("aria-checked", "true");
  });

  it("sans choix enregistré, « Auto » est coché", () => {
    renderAt("/");
    expect(screen.getByRole("radio", { name: "Auto" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Clair" })).toHaveAttribute("aria-checked", "false");
  });

  describe("sélecteur de périmètre", () => {
    it("affiche le foyer : prénoms et « Foyer · vue cumulée »", () => {
      renderAt("/");
      const trigger = screen.getByRole("button", { name: /Périmètre : Camille & Sam/ });
      expect(trigger).toHaveTextContent("Foyer · vue cumulée");
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    it("le clic ouvre le sélecteur", () => {
      const scope = scopeValue();
      renderAt("/", scope);
      fireEvent.click(screen.getByRole("button", { name: /Périmètre/ }));
      expect(scope.openChooser).toHaveBeenCalled();
    });

    it("ouvert : foyer coché, profils avec leur net, actions", () => {
      renderAt("/", scopeValue({ chooserOpen: true }));
      const menu = screen.getByRole("menu", { name: "Afficher le patrimoine de" });
      const options = within(menu).getAllByRole("menuitemradio");
      expect(options.map((o) => o.querySelector("b")!.textContent)).toEqual(["Foyer Camille & Sam", "Camille", "Sam"]);
      expect(options[0]).toHaveAttribute("aria-checked", "true");
      expect(options[0]).toHaveTextContent(/251\s141/);
      expect(options[1]).toHaveTextContent("5 comptes · bien en commun");
      expect(options[1]).toHaveTextContent(/137\s491/);
      expect(within(menu).getByRole("menuitem", { name: "Gérer le foyer fiscal" })).toBeInTheDocument();
      expect(within(menu).getByRole("menuitem", { name: "Ajouter un profil" })).toBeInTheDocument();
    });

    it("choisir un profil change le périmètre et referme", () => {
      const scope = scopeValue({ chooserOpen: true });
      renderAt("/", scope);
      fireEvent.click(screen.getByRole("menuitemradio", { name: /^Sam/ }));
      expect(scope.setScope).toHaveBeenCalledWith({ kind: "profile", id: "sam" });
      expect(scope.closeChooser).toHaveBeenCalled();
    });

    it("re-choisir le périmètre actif ne recharge rien", () => {
      const scope = scopeValue({ chooserOpen: true });
      renderAt("/", scope);
      fireEvent.click(screen.getByRole("menuitemradio", { name: /Foyer Camille & Sam/ }));
      expect(scope.setScope).not.toHaveBeenCalled();
    });

    it("demande les résumés manquants à l'ouverture", () => {
      const scope = scopeValue({ chooserOpen: true });
      renderAt("/", scope);
      expect(scope.loadSummaries).toHaveBeenCalled();
    });

    it("Échap referme", () => {
      const scope = scopeValue({ chooserOpen: true });
      renderAt("/", scope);
      fireEvent.keyDown(document, { key: "Escape" });
      expect(scope.closeChooser).toHaveBeenCalled();
    });

    it("ajouter un profil : prénom puis Ajouter", async () => {
      renderAt("/", scopeValue({ chooserOpen: true }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Ajouter un profil" }));
      fireEvent.change(screen.getByLabelText("Prénom du nouveau profil"), { target: { value: "Lou" } });
      fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
      await vi.waitFor(() => expect(addProfile).toHaveBeenCalledWith("Lou"));
    });

    it("en profil : le déclencheur nomme le profil", () => {
      renderAt("/", scopeValue({ scope: { kind: "profile", id: "sam" }, isFoyer: false, household: null, members: [PROFILES[1]] }));
      expect(screen.getByRole("button", { name: /Périmètre : Sam/ })).toBeInTheDocument();
    });
  });
});
