import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { PrivacyProvider } from "../../PrivacyContext";
import { setAppliedScope } from "../../utils/scopeStore";

const navigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => navigate };
});

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    accounts: [
      { id: "pea", label: "PEA", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
      { id: "el", label: "Épargne logement", initial_balance: 0, target: 0, color: "#fff", target_history: {} },
    ],
    allPositions: [
      { id: "p1", account_id: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 10, avg_cost: 400, shares_history: [] },
    ],
    properties: [
      { id: "b1", label: "Appartement", purchase_price: 200000, share: 0.5 },
    ],
    profiles: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
  }),
}));

import { SearchPalette } from "../SearchPalette";

const FOYER = { id: "f", label: "F", parts: 2, declarants: [{ profile_id: "camille" }, { profile_id: "sam" }] };

function scope(over: Partial<ScopeValue> = {}): ScopeValue {
  return {
    scope: { kind: "profile", id: "camille" }, isFoyer: false, household: null, members: [],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    foyers: [FOYER as any], setScope: vi.fn().mockResolvedValue(undefined), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(),
    chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
    ...over,
  };
}

function renderPalette(opts: { open?: boolean; onClose?: () => void; onAddAccount?: () => void; scope?: ScopeValue } = {}) {
  return render(
    <MemoryRouter>
      <PrivacyProvider>
        <ScopeContext.Provider value={opts.scope ?? scope()}>
          <SearchPalette open={opts.open ?? true} onClose={opts.onClose ?? (() => {})} onAddAccount={opts.onAddAccount ?? (() => {})} />
        </ScopeContext.Provider>
      </PrivacyProvider>
    </MemoryRouter>,
  );
}

const type = (q: string) => fireEvent.change(screen.getByRole("combobox"), { target: { value: q } });

describe("SearchPalette", () => {
  beforeEach(() => { navigate.mockClear(); localStorage.clear(); setAppliedScope(null); });

  it("fermée : rien", () => {
    const { container } = renderPalette({ open: false });
    expect(container.firstChild).toBeNull();
  });

  it("sans saisie : les pages de la refonte puis les actions", () => {
    renderPalette();
    for (const label of ["Accueil", "Patrimoine", "Fiscalité & foyer", "Objectifs", "Réglages", "Faire le point", "Changer de périmètre…"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText(/Passer en thème sombre/)).toBeInTheDocument();
    expect(screen.getByText(/Masquer les montants/)).toBeInTheDocument();
    expect(screen.queryByText("Dashboard")).toBeNull();
  });

  it("filtre les comptes, sans accents", () => {
    renderPalette();
    type("epargne");
    expect(screen.getByText("Épargne logement")).toBeInTheDocument();
    expect(screen.queryByText("Appartement")).not.toBeInTheDocument();
  });

  it("un compte ouvre sa fiche /patrimoine/:id", () => {
    const onClose = vi.fn();
    renderPalette({ onClose });
    type("pea");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/patrimoine/pea");
    expect(onClose).toHaveBeenCalled();
  });

  it("une position ouvre la fiche de son compte, sur la feuille de la ligne (ux-d17)", () => {
    renderPalette();
    type("cw8");
    fireEvent.click(screen.getByText(/CW8\.PA/));
    expect(navigate).toHaveBeenCalledWith("/patrimoine/pea?position=p1");
  });

  it("un bien ouvre sa fiche", () => {
    renderPalette();
    type("appart");
    fireEvent.click(screen.getByText("Appartement"));
    expect(navigate).toHaveBeenCalledWith("/patrimoine/biens/b1");
  });

  it("les groupes de patrimoine sont trouvables", () => {
    renderPalette();
    type("crypto");
    fireEvent.click(screen.getByText("Crypto"));
    expect(navigate).toHaveBeenCalledWith("/patrimoine?groupe=crypto");
  });

  it("« ajouter » trouve l'ajout de compte", () => {
    renderPalette();
    type("ajouter");
    expect(screen.getByText(/Ajouter un compte : livret/)).toBeInTheDocument();
  });

  it("ajouter un compte en profil : ouvre le formulaire", () => {
    const onAddAccount = vi.fn();
    renderPalette({ onAddAccount });
    type("livret");
    fireEvent.click(screen.getByText(/Ajouter un compte : livret/));
    expect(onAddAccount).toHaveBeenCalledWith("livrets");
  });

  it("ajouter un compte en foyer : propose de choisir le profil", () => {
    setAppliedScope({ kind: "foyer", householdId: "f" });
    const onAddAccount = vi.fn();
    const s = scope({ scope: { kind: "foyer", householdId: "f" }, isFoyer: true });
    renderPalette({ onAddAccount, scope: s });
    type("livret");
    fireEvent.click(screen.getByText(/Ajouter un compte : livret/));
    expect(onAddAccount).not.toHaveBeenCalled();
    expect(s.openChooser).toHaveBeenCalled();
  });

  it("action : basculer le thème", () => {
    renderPalette();
    fireEvent.click(screen.getByText(/Passer en thème sombre/));
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
  });

  it("action : périmètre direct", () => {
    const s = scope();
    renderPalette({ scope: s });
    type("foyer");
    fireEvent.click(screen.getByText("Afficher le foyer Camille & Sam"));
    expect(s.setScope).toHaveBeenCalledWith({ kind: "foyer", householdId: "f" });
  });

  it("flèche bas puis Entrée", () => {
    renderPalette();
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/patrimoine");
  });

  it("aucun résultat", () => {
    renderPalette();
    type("zzzz");
    expect(screen.getByText(/aucun résultat/i)).toBeInTheDocument();
  });

  it("Échap et clic sur le fond referment", () => {
    const onClose = vi.fn();
    renderPalette({ onClose });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    fireEvent.click(screen.getByTestId("palette-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(3); // Échap : champ + document ; puis le fond
  });
});
