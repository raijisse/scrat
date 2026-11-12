import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "../../components/ui";

// Incident du 12/11/2026 (données FICTIVES) : bien sans prêt relevé chaque mois
// le 28 (le CRD baisse de ~985 € à chaque échéance). « Valeur inchangée »
// enregistrait sans le montrer un CRD calculé au prorata des jours (−508 €),
// faux : le 12, aucune échéance n'était passée depuis le 28.

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let mockData: Record<string, unknown>;
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({ scope: { kind: "profile", id: "regis" }, isFoyer: false, members: [{ id: "regis", name: "Régis", color: "" }], summaries: {} }),
  useWriteProfile: () => ({ canWrite: true, profileId: "regis", reason: null, chooseLabel: "", chooseProfile: () => {} }),
}));
import { FaireLePointPage } from "../FaireLePointPage";
import { stepClock } from "../../components/point/stepGuard";

const reload = vi.fn();
const statement = (id: string, date: string, crd: number) => ({ id, property_id: "res", date, estimated_value: 350000, crd, crd_source: "releve" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 15, 54));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "apply_operation" ? [{ id: "op-new" }] : true));
  reload.mockReset().mockResolvedValue({});
  // Chaque lecture de l'horloge du garde-fou : une seconde plus tard (un humain).
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  mockData = {
    everLoaded: true,
    profiles: [{ id: "regis", name: "Régis", color: "" }],
    currentProfile: "regis",
    currency: "EUR",
    accounts: [{ id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} }],
    entries: [{ id: "1", account_id: "livret", date: "2026-10-03", balance: 1000, contribution: 0 }],
    allPositions: [], portfolios: {}, envelopeSummaries: [], loans: [],
    properties: [{ id: "res", label: "Résidence principale", purchase_price: 320000, share: 0.55 }],
    propertyUpdates: [
      statement("u8", "2026-08-28", 264004.47),
      statement("u9", "2026-09-28", 263019.48),
      statement("u10", "2026-10-28", 262034.49),
    ],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 49000 }, ultimateTarget: null,
    reload,
  };
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <FaireLePointPage />
      </ToastProvider>
    </MemoryRouter>,
  );

const digits = (el: HTMLElement) => (el as HTMLInputElement).value.replace(/\s/g, "");

/** Commence le point et passe le livret : l'étape du bien est la dernière. */
function toProperty() {
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
  fireEvent.click(screen.getByRole("button", { name: "Passer" }));
  expect(screen.getByRole("heading", { name: "Résidence principale" })).toBeInTheDocument();
}

describe("Faire le point — bien sans prêt (incident du 12/11/2026)", () => {
  it("le restant dû pré-rempli est le dernier relevé tel quel, et un lien propose d'ajouter le prêt", () => {
    toProperty();
    expect(digits(screen.getByLabelText("Valeur estimée"))).toBe("350000,00");
    expect(digits(screen.getByLabelText("Capital restant dû"))).toBe("262034,49");
    const link = screen.getByRole("link", { name: "Ajouter le prêt" });
    expect(link.getAttribute("href")).toBe("/patrimoine/biens/res?pret=ajouter");
  });

  it("aucun bouton n'écrit autre chose que les champs : plus de « Valeur inchangée » ; Passer est un vrai bouton et n'écrit rien", () => {
    toProperty();
    expect(screen.queryByRole("button", { name: /inchangé/i })).toBeNull();
    const skip = screen.getByRole("button", { name: "Passer" });
    expect(skip).toHaveClass("ui-btn");
    expect(screen.getByRole("button", { name: "Enregistrer" })).toHaveClass("btn-primary");
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("Enregistrer écrit les champs visibles, le confirme avec Annuler ; Annuler le défait en une requête et revient à l'étape", async () => {
    toProperty();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", {
        profileId: "regis",
        ops: [{
          kind: "property_valuation", date: "2026-11-12", estimated_value: 350000, crd: 262034.49,
          targets: [{ profile_id: "regis", property_id: "res" }],
        }],
      }],
    ]);
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("Résidence principale : relevé du 12 nov. 2026 enregistré");

    // Dernière étape : le récap liste ce qui a été enregistré.
    await waitFor(() => expect(reload).toHaveBeenCalled());
    const recorded = await screen.findByRole("list", { name: "Relevés enregistrés" });
    const row = within(recorded).getByText("Résidence principale").closest("li")!;
    expect(row.textContent?.replace(/\s/g, "")).toMatch(/350000€·restantdû262034€/);

    invokeMock.mockClear();
    await act(async () => {
      fireEvent.click(within(toast).getByRole("button", { name: "Annuler" }));
    });
    expect(invokeMock.mock.calls).toEqual([["delete_operation", { profileId: "regis", operationId: "op-new" }]]);
    expect(screen.getByRole("status")).toHaveTextContent("Relevé de Résidence principale retiré");
    expect(screen.getByRole("heading", { name: "Résidence principale" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeInTheDocument();

    // Revalider après l'annulation : une nouvelle écriture, pas un remplacement d'une opération défaite.
    invokeMock.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(invokeMock.mock.calls[0][1]).not.toHaveProperty("replaces");
  });

  it("le CRD saisi plus bas que le dernier relevé se lit comme du capital remboursé, et c'est lui qui part", async () => {
    toProperty();
    fireEvent.change(screen.getByLabelText("Capital restant dû"), { target: { value: "261 049,50" } });
    expect(screen.getByText(/de capital remboursé/)).toBeInTheDocument();
    // Revue lot 5 : l'estimation reste dite, derrière « i ».
    expect(screen.getByRole("button", { name: /Capital remboursé/ })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(invokeMock.mock.calls[0][1].ops[0]).toMatchObject({ estimated_value: 350000, crd: 261049.5 });
  });
});

/** Ce que fait le navigateur sur Entrée : keydown, puis (non empêché) soumission implicite. */
async function enter(el: HTMLElement, init: { repeat?: boolean } = {}) {
  await act(async () => {
    if (fireEvent.keyDown(el, { key: "Enter", code: "Enter", ...init })) fireEvent.submit(el.closest("form")!);
  });
}
const applied = () => invokeMock.mock.calls.filter(([c]) => c === "apply_operation");
const withIds = () =>
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "apply_operation" ? [{ id: `op-${applied().length}` }] : true));

describe("Faire le point — rien ne s'enregistre sans avoir été vu (revue du 12/11/2026)", () => {
  it("Entrée dans « Valeur estimée » mène au restant dû sans rien enregistrer ; seul le dernier champ enregistre", async () => {
    toProperty();
    const value = screen.getByLabelText("Valeur estimée");
    const crd = screen.getByLabelText("Capital restant dû");
    expect(value).toHaveAttribute("enterkeyhint", "next");
    expect(crd).toHaveAttribute("enterkeyhint", "done");
    fireEvent.change(value, { target: { value: "355 000" } });
    await enter(value);
    expect(applied()).toHaveLength(0);
    expect(document.activeElement).toBe(crd);
    await enter(crd);
    expect(applied()).toHaveLength(1);
    expect(applied()[0][1].ops[0]).toMatchObject({ estimated_value: 355000, crd: 262034.49 });
  });

  it("une touche Entrée maintenue (répétée) n'enregistre rien", async () => {
    toProperty();
    await enter(screen.getByLabelText("Capital restant dû"), { repeat: true });
    expect(applied()).toHaveLength(0);
  });

  it("Entrée deux fois de suite : la seconde ne valide pas l'étape suivante, que l'on n'a pas encore vue", async () => {
    let t = 0;
    vi.spyOn(stepClock, "now").mockImplementation(() => t);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    t += 2000; // le temps de lire le livret
    await enter(screen.getByLabelText(/Dont versé/));
    expect(applied()).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Résidence principale" })).toBeInTheDocument();
    t += 150; // seconde frappe, aussitôt : sur le bien, jamais affiché jusque-là
    await enter(screen.getByLabelText("Capital restant dû"));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(applied()).toHaveLength(1);
    // Une fois l'étape vue, elle s'enregistre.
    t += 1000;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(applied()).toHaveLength(2);
  });

  it("double tap sur « Commencer » : le second n'enregistre pas la première étape", async () => {
    let t = 0;
    vi.spyOn(stepClock, "now").mockImplementation(() => t);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    t += 200;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(applied()).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "Livret A" })).toBeInTheDocument();
  });

  it("« Ajouter le prêt » avec une saisie en cours demande d'abord de quitter le point", () => {
    toProperty();
    fireEvent.change(screen.getByLabelText("Capital restant dû"), { target: { value: "261 000" } });
    fireEvent.click(screen.getByRole("link", { name: "Ajouter le prêt" }));
    expect(screen.getByRole("dialog", { name: "Quitter le point ?" })).toBeInTheDocument();
  });
});

describe("Faire le point — bien commun en vue profil", () => {
  it("le relevé vise aussi la copie de l'autre propriétaire, en une opération", async () => {
    mockData.profiles = [{ id: "regis", name: "Régis", color: "" }, { id: "eva", name: "Eva", color: "" }];
    mockData.households = [{ id: "h", label: "Foyer", parts: 2, declarants: [{ profile_id: "regis", taxable_income: 0 }, { profile_id: "eva", taxable_income: 0 }] }];
    invokeMock.mockImplementation(async (cmd: string, args?: { profileId?: string }) => {
      if (cmd === "get_all_data" && args?.profileId === "eva") {
        return { properties: [{ id: "rp-eva", label: "résidence principale", purchase_price: 320000, share: 0.45 }] };
      }
      return cmd === "apply_operation" ? [{ id: "op-new" }] : true;
    });
    toProperty();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(applied()[0][1]).toMatchObject({
      profileId: "regis",
      ops: [{ targets: [{ profile_id: "regis", property_id: "res" }, { profile_id: "eva", property_id: "rp-eva" }] }],
    });
  });
});

describe("Faire le point — annuler ce qui a été enregistré", () => {
  it("après Retour et correction, Annuler rétablit le relevé d'avant la correction, il ne retire pas tout", async () => {
    withIds();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "1300" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    const [, first] = applied()[0];
    fireEvent.click(screen.getByRole("button", { name: "Retour" }));
    fireEvent.change(screen.getByLabelText(/Solde au/), { target: { value: "1400" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    expect(applied()[1][1]).toMatchObject({ replaces: ["op-1"], ops: [{ balance: 1400 }] });
    invokeMock.mockClear();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Annuler" }));
    });
    // La correction est remplacée par le relevé d'avant, en une requête.
    expect(invokeMock.mock.calls).toEqual([["apply_operation", { ...first, replaces: ["op-2"] }]]);
    expect(screen.getByRole("status")).toHaveTextContent("Livret A : relevé précédent rétabli");
  });

  it("le récap propose d'annuler chaque relevé enregistré ; la ligne disparaît", async () => {
    withIds();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    });
    const list = await screen.findByRole("list", { name: "Relevés enregistrés" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    invokeMock.mockClear();
    await act(async () => {
      fireEvent.click(within(list).getByRole("button", { name: "Annuler le relevé de Livret A" }));
    });
    expect(invokeMock.mock.calls).toEqual([["delete_operation", { profileId: "regis", operationId: "op-1" }]]);
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Relevés enregistrés" })).getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getByText(/1 relevé$/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Relevé de Livret A retiré");
  });
});
