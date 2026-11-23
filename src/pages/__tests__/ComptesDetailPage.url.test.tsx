import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation, useNavigationType } from "react-router-dom";
import type { DashboardData, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../utils/mergeProfiles";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { setAppliedScope } from "../../utils/scopeStore";

// Adresse de la fiche (N4, N5) : l'onglet du téléphone, la position et
// l'opération à ouvrir. La feuille ne touche pas à l'historique ici : c'est
// ui/Sheet.tsx qui pose sa propre entrée (lot « retour arrière »).
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const profiles: Profile[] = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];
const CW8 = "a0078465-cd06-5fd3-bcba-9e9c5e6c3fcd";

let phone = true;
vi.mock("../../platform", async (orig) => ({ ...(await orig<typeof import("../../platform")>()), useIsPhone: () => phone }));
vi.mock("../../invoke-adapter", () => ({ invoke: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/GeoMap", () => ({ GeoMap: () => null }));
vi.mock("../../components/GeoDonut", () => ({ GeoDonut: () => null }));

function appFrom(d: DashboardData) {
  return {
    accounts: d.accounts, entries: d.entries, projection: d.projection, portfolios: d.portfolios, allPositions: d.positions,
    dividendsReceived: d.dividends_received, maturities: d.maturities, envelopeSummaries: d.envelope_summaries,
    accountReturns: d.account_returns, accountHistory: d.account_history, taxSavings: d.tax_savings, currency: d.currency,
    netWorth: d.net_worth, properties: d.properties, propertyUpdates: d.property_updates, history: d.history,
    households: d.households, everLoaded: true, currentProfile: "camille", profiles, reload: vi.fn(), deleteEntry: vi.fn(),
    operations: d.operations ?? [], tickerZones: d.ticker_zones ?? {},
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

/** Sonde : l'adresse courante et la nature de la dernière navigation. */
function Where() {
  const { search } = useLocation();
  const type = useNavigationType();
  return <output data-testid="where" data-type={type}>{search}</output>;
}

function renderAt(url: string, s: ScopeValue = scope()) {
  return render(
    <ScopeContext.Provider value={s}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/patrimoine/:accountId" element={<><ComptesDetailPage /><Where /></>} />
        </Routes>
      </MemoryRouter>
    </ScopeContext.Provider>,
  );
}
const where = () => screen.getByTestId("where");
const foyer = () => {
  const r = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
  if (!r.ok) throw new Error("fusion");
  app = appFrom(r.data);
  setAppliedScope({ kind: "foyer", householdId: "foyer-demo" });
  return scope({ scope: { kind: "foyer", householdId: "foyer-demo" }, isFoyer: true, members: profiles });
};
const tab = (name: RegExp) => screen.getByRole("tab", { name });

beforeEach(() => {
  phone = true;
  app = appFrom(camille);
  setAppliedScope(null);
});

describe("Fiche compte — onglet dans l'adresse (téléphone)", () => {
  it("sans paramètre : Aperçu", () => {
    renderAt("/patrimoine/pea");
    expect(tab(/Aperçu/)).toHaveAttribute("aria-selected", "true");
  });

  it("?onglet=positions rouvre l'onglet Positions (retour sur la fiche)", () => {
    renderAt("/patrimoine/pea?onglet=positions");
    expect(tab(/Positions/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByText("CW8.PA").length).toBeGreaterThan(0);
  });

  it("changer d'onglet réécrit l'adresse sans entrée d'historique ; Aperçu la nettoie", () => {
    renderAt("/patrimoine/pea");
    fireEvent.click(tab(/Opérations/));
    expect(where()).toHaveTextContent("?onglet=operations");
    expect(where()).toHaveAttribute("data-type", "REPLACE");
    fireEvent.click(tab(/Aperçu/));
    expect(where().textContent).toBe("");
  });

  it("onglet inconnu ou sans objet (un livret n'a pas de positions) : Aperçu", () => {
    renderAt("/patrimoine/livret-a?onglet=positions");
    expect(tab(/Aperçu/)).toHaveAttribute("aria-selected", "true");
  });
});

describe("Fiche compte — ?position= ouvre la feuille de la ligne", () => {
  it("ouvre la feuille, sur l'onglet Positions, puis retire le paramètre (replace)", async () => {
    renderAt(`/patrimoine/pea?position=${CW8}`);
    expect(await screen.findByRole("dialog", { name: "CW8.PA" })).toBeInTheDocument();
    expect(where().textContent).toBe("?onglet=positions");
    expect(where()).toHaveAttribute("data-type", "REPLACE");
    // Fermer la feuille laisse sur la liste des positions.
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tab(/Positions/)).toHaveAttribute("aria-selected", "true");
  });

  it("sur ordinateur : la feuille, sans onglet dans l'adresse", async () => {
    phone = false;
    renderAt(`/patrimoine/pea?position=${CW8}`);
    expect(await screen.findByRole("dialog", { name: "CW8.PA" })).toBeInTheDocument();
    expect(where().textContent).toBe("");
  });

  it("position inconnue : rien ne s'ouvre, le paramètre part", async () => {
    renderAt("/patrimoine/pea?position=inconnue");
    await waitFor(() => expect(where().textContent).toBe(""));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("en foyer, l'id préfixé de la position est celui de la ligne", async () => {
    const s = foyer();
    renderAt(`/patrimoine/camille:pea?position=camille:${CW8}`, s);
    expect(await screen.findByRole("dialog", { name: "CW8.PA" })).toBeInTheDocument();
  });
});

describe("Fiche compte — ?action=operation ouvre la feuille d'opération", () => {
  it("ouvre la feuille et retire le paramètre (replace)", async () => {
    renderAt("/patrimoine/livret-a?action=operation");
    expect(await screen.findByRole("dialog", { name: /Opération/ })).toBeInTheDocument();
    expect(where().textContent).toBe("");
    expect(where()).toHaveAttribute("data-type", "REPLACE");
  });

  it("en foyer : la feuille s'ouvre aussi (elle écrit chez le titulaire)", async () => {
    const s = foyer();
    renderAt("/patrimoine/sam:livret-a?action=operation", s);
    expect(await screen.findByRole("dialog", { name: /Opération/ })).toBeInTheDocument();
  });
});
