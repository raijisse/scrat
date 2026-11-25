import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PrivacyProvider } from "../../PrivacyContext";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({ profiles: [{ id: "camille", name: "Camille", color: "" }], currency: "EUR", addProfile: vi.fn() }),
}));

import { Topbar } from "../Topbar";

function renderBar(onSearchClick = () => {}, at = "/") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <PrivacyProvider>
        <Topbar onSearchClick={onSearchClick} />
      </PrivacyProvider>
    </MemoryRouter>,
  );
}

const FOYER = { id: "f", label: "F", parts: 2, declarants: [{ profile_id: "camille" }] };
function openSheet() {
  const scope: ScopeValue = {
    scope: { kind: "profile", id: "camille" }, isFoyer: false, household: null, members: [],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    foyers: [FOYER as any], setScope: vi.fn().mockResolvedValue(undefined), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(),
    chooserOpen: true, openChooser: vi.fn(), closeChooser: vi.fn(),
  };
  return render(
    <MemoryRouter>
      <PrivacyProvider>
        <ScopeContext.Provider value={scope}>
          <Topbar onSearchClick={() => {}} />
        </ScopeContext.Provider>
      </PrivacyProvider>
    </MemoryRouter>,
  );
}

describe("Topbar (téléphone)", () => {
  beforeEach(() => localStorage.clear());

  it("porte data-tauri-drag-region (fenêtre Mac étroite : seule poignée de déplacement)", () => {
    const { container } = renderBar();
    expect(container.querySelector(".topbar")!.hasAttribute("data-tauri-drag-region")).toBe(true);
  });

  it("pilule de périmètre, recherche, œil et réglages, chacun une cible", () => {
    renderBar();
    expect(screen.getByRole("button", { name: /^Périmètre/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rechercher" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Masquer les montants" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Réglages" })).toHaveAttribute("href", "/reglages");
  });

  it("la roue dentée dit quand on est dans les Réglages", () => {
    renderBar(() => {}, "/reglages");
    expect(screen.getByRole("link", { name: "Réglages" })).toHaveAttribute("aria-current", "page");
  });

  it("la feuille de périmètre : profils et ajout, sans « Foyer fiscal » ni « Réglages »", () => {
    openSheet();
    const sheet = screen.getByRole("menu", { name: "Afficher le patrimoine de" });
    expect(within(sheet).getByRole("menuitemradio", { name: /^Camille/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("menuitem", { name: "Ajouter un profil" })).toBeInTheDocument();
    expect(within(sheet).queryByRole("menuitem", { name: /foyer fiscal/i })).toBeNull();
    expect(within(sheet).queryByRole("menuitem", { name: "Réglages" })).toBeNull();
  });

  it("la loupe appelle onSearchClick", () => {
    const onSearchClick = vi.fn();
    renderBar(onSearchClick);
    fireEvent.click(screen.getByRole("button", { name: "Rechercher" }));
    expect(onSearchClick).toHaveBeenCalledTimes(1);
  });

  it("l'œil bascule le mode confidentialité", () => {
    renderBar();
    fireEvent.click(screen.getByRole("button", { name: "Masquer les montants" }));
    expect(screen.getByRole("button", { name: "Afficher les montants" })).toHaveAttribute("aria-pressed", "true");
  });
});
