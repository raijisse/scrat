import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { PrivacyProvider } from "../../PrivacyContext";
import { setAppliedScope } from "../../utils/scopeStore";
import { OWNER_ACCESS, setAccess } from "../../utils/access";

const navigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => navigate };
});

const acc = (id: string, label: string) => ({ id, label, initial_balance: 0, target: 0, color: "#fff", target_history: {} });
const PROFILE_DATA = {
  accounts: [acc("pea", "PEA"), acc("el", "Épargne logement")],
  allPositions: [
    { id: "p1", account_id: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 10, avg_cost: 400, shares_history: [] },
  ],
  properties: [
    { id: "b1", label: "Appartement", purchase_price: 200000, share: 0.5 },
  ],
  profiles: [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }],
};
// Vue foyer : ids préfixés par le profil (mergeProfiles), deux « Livret A ».
const FOYER_DATA = {
  ...PROFILE_DATA,
  accounts: [acc("camille:livret-a", "Livret A"), acc("camille:pea", "PEA"), acc("sam:livret-a", "Livret A"), acc("sam:cto", "CTO Trade Republic")],
  allPositions: [
    { id: "camille:p1", account_id: "camille:pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 10, avg_cost: 400, shares_history: [] },
  ],
  properties: [
    { id: "camille:b1", label: "Appartement", purchase_price: 200000, share: 0.5 },
    { id: "sam:b1", label: "Appartement", purchase_price: 200000, share: 0.5 },
  ],
};
let appData = PROFILE_DATA;
vi.mock("../../AppDataContext", () => ({ useAppData: () => appData }));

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
  beforeEach(() => { navigate.mockClear(); localStorage.clear(); setAppliedScope(null); appData = PROFILE_DATA; });

  it("fermée : rien", () => {
    const { container } = renderPalette({ open: false });
    expect(container.firstChild).toBeNull();
  });

  it("sans saisie : les pages de la refonte puis les actions", () => {
    renderPalette();
    for (const label of ["Accueil", "Patrimoine", "Fiscalité & foyer", "Objectifs", "Abonnements", "Réglages", "Faire le point", "Changer de périmètre…"]) {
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

  it("un compte trouvé propose aussi « Opération · <compte> », qui ouvre la feuille d'opération", () => {
    renderPalette();
    type("pea");
    const labels = screen.getAllByRole("option").map((o) => o.querySelector(".palette-label")?.textContent);
    expect(labels.slice(0, 2)).toEqual(["PEA", "Opération · PEA"]);
    fireEvent.click(screen.getByText("Opération · PEA"));
    expect(navigate).toHaveBeenCalledWith("/patrimoine/pea?action=operation");
  });

  it("« opération » liste l'opération de chaque compte", () => {
    renderPalette();
    type("operation");
    expect(screen.getByText("Opération · PEA")).toBeInTheDocument();
    expect(screen.getByText("Opération · Épargne logement")).toBeInTheDocument();
  });

  it("lien de partage (lecture seule) : pas d'entrée « Opération »", () => {
    setAccess({ owner: false, profileIds: ["camille"], householdId: null });
    try {
      renderPalette();
      type("pea");
      expect(screen.getByText("PEA")).toBeInTheDocument();
      expect(screen.queryByText("Opération · PEA")).toBeNull();
    } finally {
      setAccess(OWNER_ACCESS);
    }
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

  describe("vue foyer : à qui est le compte", () => {
    const foyer = () => {
      appData = FOYER_DATA;
      setAppliedScope({ kind: "foyer", householdId: "f" });
      return scope({ scope: { kind: "foyer", householdId: "f" }, isFoyer: true });
    };
    const rows = () => screen.getAllByRole("option").map((o) => [o.querySelector(".palette-label")?.textContent, o.querySelector(".palette-kind")?.textContent]);

    it("deux « Livret A » : le prénom du titulaire dans le type", () => {
      renderPalette({ scope: foyer() });
      type("livret");
      expect(rows().filter(([, k]) => k?.startsWith("compte"))).toEqual([["Livret A", "compte · Camille"], ["Livret A", "compte · Sam"]]);
    });

    it("« sam » trouve les comptes de Sam, après ce qui porte « Sam » dans son libellé", () => {
      renderPalette({ scope: foyer() });
      type("sam");
      const r = rows();
      expect(r.slice(0, 2)).toEqual([["Afficher le foyer Camille & Sam", "périmètre"], ["Afficher le profil de Sam", "périmètre"]]);
      expect(r).toContainEqual(["Livret A", "compte · Sam"]);
      expect(r).toContainEqual(["CTO Trade Republic", "compte · Sam"]);
      expect(r).toContainEqual(["Appartement", "bien · Sam"]);
      expect(r.some(([, k]) => k?.endsWith("Camille"))).toBe(false);
      // Le prénom seul ne liste pas une opération par compte.
      expect(r.some(([l]) => l?.startsWith("Opération"))).toBe(false);
    });

    it("« livret sam » : le livret de Sam seulement, et son opération", () => {
      renderPalette({ scope: foyer() });
      type("livret sam");
      // Le libellé dit déjà l'action : le type ne porte que le titulaire.
      expect(rows()).toEqual([["Livret A", "compte · Sam"], ["Opération · Livret A", "Sam"]]);
      fireEvent.click(screen.getByText("Opération · Livret A"));
      expect(navigate).toHaveBeenCalledWith("/patrimoine/sam:livret-a?action=operation");
    });

    it("une position dit aussi son titulaire et ouvre sa feuille", () => {
      renderPalette({ scope: foyer() });
      type("cw8");
      expect(rows()).toEqual([["CW8.PA — Amundi MSCI World", "position · Camille"]]);
      fireEvent.click(screen.getByText(/CW8\.PA/));
      expect(navigate).toHaveBeenCalledWith("/patrimoine/camille:pea?position=camille:p1");
    });
  });

  it("vue profil : le type seul, sans prénom", () => {
    renderPalette();
    type("pea");
    expect(screen.getAllByRole("option")[0].querySelector(".palette-kind")?.textContent).toBe("compte");
  });

  it("Échap et clic sur le fond referment", () => {
    const onClose = vi.fn();
    renderPalette({ onClose });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    fireEvent.click(screen.getByTestId("palette-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(3); // Échap : champ + document ; puis le fond
  });
});
