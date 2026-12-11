import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Household, Profile } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
const createProfile = vi.fn<(name: string, opts?: { switchTo?: boolean }) => Promise<Profile>>();
const account = { id: "a1", label: "Livret A", initial_balance: 1200, target: 0, color: "#fff", target_history: {}, envelope_type: "livret_a" } as unknown as Account;
const ALICE = { id: "alice", name: "Alice", color: "#fff" };
let appData = {
  accounts: [] as Account[],
  profiles: [ALICE] as Profile[],
  projection: null, currency: "EUR",
  currentProfile: "alice", reload, createProfile,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => appData }));

import { OnboardingWizard } from "../OnboardingWizard";
import { TourProvider } from "../tour/TourProvider";
import { TourPanel } from "../tour/TourPanel";
import { accountPayload, releveOf } from "../onboarding/QuickAccountForm";
import { todayLocalIso } from "../../utils/dates";
import { versedUnknown } from "../../utils/exitTax";

function renderWizard(onDone = vi.fn(), needsProfile = false) {
  return render(<MemoryRouter><OnboardingWizard onDone={onDone} needsProfile={needsProfile} /></MemoryRouter>);
}

beforeEach(() => {
  invokeMock.mockReset(); invokeMock.mockResolvedValue(true); reload.mockReset(); localStorage.clear();
  createProfile.mockReset();
  createProfile.mockImplementation(async (name) => ({ id: name.toLowerCase(), name, color: "#fff" }));
  appData = { ...appData, accounts: [], profiles: [ALICE], currentProfile: "alice" };
});

const start = () => fireEvent.click(screen.getByRole("button", { name: /C'est parti/i }));

describe("OnboardingWizard", () => {
  it("starts on the welcome step and advances to accounts", () => {
    renderWizard();
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
    start();
    expect(screen.getByRole("heading", { name: "Tes comptes" })).toBeInTheDocument();
  });

  it("aucun compte d'exemple : la liste part vide", () => {
    renderWizard();
    start();
    expect(screen.getByText(/Aucun compte/i)).toBeInTheDocument();
    expect(screen.queryByText(/exemples/i)).toBeNull();
  });

  it("liste les comptes ajoutés, avec leur valeur", () => {
    appData = { ...appData, accounts: [account] };
    const { container } = renderWizard();
    start();
    const list = container.querySelector(".ob-accounts") as HTMLElement;
    expect(list).toHaveTextContent("Livret A");
    expect(list).toHaveTextContent(/1\s?200/);
    expect(screen.getByRole("button", { name: "Retirer Livret A" })).toBeInTheDocument();
  });

  it("installation neuve : demande le prénom, crée le profil puis passe aux comptes", async () => {
    appData = { ...appData, profiles: [], currentProfile: "" };
    renderWizard(vi.fn(), true);
    expect(screen.getByRole("button", { name: /C'est parti/i })).toBeDisabled(); // prénom obligatoire
    fireEvent.change(screen.getByLabelText(/Comment t'appelles-tu/i), { target: { value: "  Camille " } });
    start();
    await waitFor(() => expect(createProfile).toHaveBeenCalledWith("Camille"));
    expect(createProfile).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("heading", { name: "Tes comptes" })).toBeInTheDocument();
  });

  it("mode couple : crée le profil du/de la conjoint·e sans basculer dessus ni lui reproposer l'accueil", async () => {
    appData = { ...appData, profiles: [], currentProfile: "" };
    renderWizard(vi.fn(), true);
    fireEvent.change(screen.getByLabelText(/Comment t'appelles-tu/i), { target: { value: "Camille" } });
    fireEvent.click(screen.getByLabelText(/conjoint·e \(un profil chacun\)/i));
    fireEvent.change(screen.getByLabelText(/Prénom du\/de la conjoint·e/i), { target: { value: "Sam" } });
    start();
    await waitFor(() => expect(createProfile).toHaveBeenCalledWith("Sam", { switchTo: false }));
    expect(createProfile.mock.calls[0]).toEqual(["Camille"]);
    expect(localStorage.getItem("scrat-onboarding-done.sam")).toBe("true");
  });

  it("affiche l'erreur du serveur si la création échoue", async () => {
    appData = { ...appData, profiles: [], currentProfile: "" };
    createProfile.mockRejectedValueOnce(new Error("Identifiant de profil invalide"));
    renderWizard(vi.fn(), true);
    fireEvent.change(screen.getByLabelText(/Comment t'appelles-tu/i), { target: { value: "Camille" } });
    start();
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalide/);
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
  });

  it("la visite guidée ne démarre PAS pendant la mise en place (elle vient après, sur les vraies données)", () => {
    render(<MemoryRouter><TourProvider><OnboardingWizard onDone={vi.fn()} /><TourPanel /></TourProvider></MemoryRouter>);
    start();
    expect(screen.queryByRole("dialog", { name: /Visite guidée/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Tes comptes" })).toBeInTheDocument();
  });

  it("shows a step indicator and a Précédent button that goes back", () => {
    renderWizard();
    expect(screen.getByText("1 / 5")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Précédent/i })).toBeNull();
    start();
    expect(screen.getByText("2 / 5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Précédent/i }));
    expect(screen.getByText(/Bienvenue/i)).toBeInTheDocument();
  });

  it("ajoute un PEA : date d'ouverture, versé, et sa valeur en relevé du jour", async () => {
    invokeMock.mockResolvedValue({ id: "new", label: "PEA" });
    renderWizard();
    start();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "pea" } });
    fireEvent.change(screen.getByLabelText("Valeur aujourd'hui"), { target: { value: "23 602,38" } });
    fireEvent.change(screen.getByLabelText("Date d'ouverture"), { target: { value: "2021-03-15" } });
    fireEvent.change(screen.getByLabelText("Versé depuis l'ouverture"), { target: { value: "18 000" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter ce compte" }));
    // La valeur n'est pas un versé : solde d'ouverture 0, versé déclaré à part.
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", {
      label: "PEA", envelopeType: "pea", initialBalance: 0, target: 0, openingDate: "2021-03-15", totalDeposits: 18000,
    }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", {
      accountId: "new", date: todayLocalIso(), contribution: 0, balance: 23602.38, deductible: false,
    }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("versé laissé vide : aucun versé enregistré (impôt « — », jamais 0 €)", async () => {
    invokeMock.mockResolvedValue({ id: "av1", label: "Assurance-vie" });
    renderWizard();
    start();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "assurance_vie" } });
    fireEvent.change(screen.getByLabelText("Valeur aujourd'hui"), { target: { value: "30000" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter ce compte" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ initialBalance: 0, totalDeposits: null })));
    const payload = accountPayload("assurance_vie", "", 30000, "");
    expect(payload.totalDeposits).toBeNull();
    const account = { id: "av1", envelope_type: "assurance_vie" as const, initial_balance: payload.initialBalance };
    const entry = { ...releveOf("av1", 30000), account_id: "av1" };
    expect(versedUnknown(account, [entry], 30000)).toBe(true);
  });

  it("un livret garde sa valeur en solde d'ouverture, sans champ versé, et son relevé du jour", async () => {
    invokeMock.mockResolvedValue({ id: "la", label: "Livret A" });
    renderWizard();
    start();
    expect(screen.queryByLabelText("Versé depuis l'ouverture")).toBeNull();
    fireEvent.change(screen.getByLabelText("Valeur aujourd'hui"), { target: { value: "12000" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter ce compte" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ envelopeType: "livret_a", initialBalance: 12000, totalDeposits: null })));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_entry", expect.objectContaining({ accountId: "la", balance: 12000, contribution: 0 })));
  });

  it("une crypto devient un compte « autre » classé crypto", async () => {
    invokeMock.mockResolvedValue({ id: "c1", label: "Crypto" });
    renderWizard();
    start();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "crypto" } });
    fireEvent.change(screen.getByLabelText("Valeur aujourd'hui"), { target: { value: "1600" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter ce compte" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "c1", assetClass: "crypto" }));
    expect(accountPayload("crypto", "", 1600, "").envelopeType).toBe("other");
  });

  it("foyer fiscal : les deux profils créés sont déclarants d'office", async () => {
    appData = { ...appData, profiles: [ALICE, { id: "sam", name: "Sam", color: "#000" }], currentProfile: "alice" };
    renderWizard();
    start();
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));
    expect(screen.getByRole("heading", { name: "Foyer fiscal" })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Sam"));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le foyer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_household", expect.anything()));
    const hh = (invokeMock.mock.calls.find((c) => c[0] === "set_household")![1] as { household: Household }).household;
    expect(hh.declarants.map((d) => d.profile_id)).toEqual(["alice", "sam"]);
    expect(await screen.findByRole("heading", { name: "Ton logement" })).toBeInTheDocument();
  });

  const toHome = () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));      // accounts → foyer
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));        // foyer → logement
  };

  it("logement : « Passer » en un geste, sans rien écrire", () => {
    renderWizard();
    toHome();
    expect(screen.getByRole("heading", { name: "Ton logement" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));
    expect(screen.getByRole("heading", { name: "Objectif patrimoine" })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("add_property", expect.anything());
  });

  it("logement seul : le bien (résidence principale) et son estimation du jour, restant dû nul", async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "add_property" ? { id: "home" } : []));
    renderWizard();
    toHome();
    // Seul dans le foyer : pas de parts à saisir.
    expect(screen.queryByLabelText(/Part de/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Valeur aujourd'hui"), { target: { value: "320 000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le logement" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_property", {
      label: "Résidence principale", purchasePrice: 320000, owners: [{ profile_id: "alice", share: 1 }], purchaseDate: null, usage: "principale",
    }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("apply_operation", {
      ops: [{ kind: "property_valuation", date: todayLocalIso(), estimated_value: 320000, crd: 0, targets: [{ profile_id: "alice", property_id: "home" }] }],
    }));
    expect(invokeMock).not.toHaveBeenCalledWith("add_loan", expect.anything());
    expect(await screen.findByRole("heading", { name: "Objectif patrimoine" })).toBeInTheDocument();
  });

  it("logement à deux avec un prêt : parts de chacun, prêt sur les deux copies, restant dû par l'échéancier", async () => {
    appData = {
      ...appData,
      profiles: [ALICE, { id: "sam", name: "Sam", color: "#000" }],
      households: [{ id: "f", label: "Foyer", parts: 2, declarants: [{ profile_id: "alice", taxable_income: 0 }, { profile_id: "sam", taxable_income: 0 }] }],
    } as typeof appData;
    invokeMock.mockImplementation(async (cmd: string, args?: { profileId?: string }) => {
      if (cmd === "add_property") return { id: "home" };
      if (cmd === "get_all_data" && args?.profileId === "sam") return { properties: [{ id: "home-sam", label: "Résidence principale", purchase_price: 300000, share: 0.5 }] };
      if (cmd === "add_loan") return { id: "loan" };
      return [];
    });
    renderWizard();
    toHome();
    fireEvent.change(screen.getByLabelText("Valeur aujourd'hui"), { target: { value: "320 000" } });
    fireEvent.change(screen.getByLabelText("Prix d'achat"), { target: { value: "300 000" } });
    fireEvent.change(screen.getByLabelText("Part de Alice (%)"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Part de Sam (%)"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Montant emprunté"), { target: { value: "250 000" } });
    fireEvent.change(screen.getByLabelText("Taux annuel (%)"), { target: { value: "3,2" } });
    fireEvent.change(screen.getByLabelText("Première échéance"), { target: { value: "2022-02-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le logement" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_property", expect.objectContaining({
      purchasePrice: 300000, owners: [{ profile_id: "alice", share: 0.5 }, { profile_id: "sam", share: 0.5 }],
    })));
    const targets = [{ profile_id: "alice", property_id: "home" }, { profile_id: "sam", property_id: "home-sam" }];
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("add_loan", {
      loan: expect.objectContaining({ principal: 250000, annual_rate: 0.032, duration_months: 300, first_payment_date: "2022-02-05", start_date: "2022-01-05" }),
      targets, insurance: [],
    }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("apply_operation", {
      ops: [{ kind: "property_valuation", date: todayLocalIso(), estimated_value: 320000, targets }],
    }));
  });

  it("skipping through foyer and objective calls onDone", async () => {
    const onDone = vi.fn();
    renderWizard(onDone);
    start();
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));      // accounts → foyer
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));        // foyer → logement
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));        // logement → objective
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));        // objective → done
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    // Objectif passé : rien n'est créé.
    expect(invokeMock).not.toHaveBeenCalledWith("add_project", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("set_pinned_project", expect.anything());
  });

  it("setting an objective creates a pinned « Objectif patrimoine » project (net_worth), then onDone", async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "add_project" ? { id: "p-1" } : true));
    const onDone = vi.fn();
    renderWizard(onDone);
    start();
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));
    fireEvent.change(screen.getByLabelText(/Montant visé/i), { target: { value: "500 000" } });
    fireEvent.change(screen.getByLabelText(/Date cible/i), { target: { value: "2035-06-30" } });
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const calls = invokeMock.mock.calls.filter(([cmd]) => cmd === "add_project" || cmd === "set_pinned_project");
    expect(calls).toEqual([
      ["add_project", { project: {
        kind: "net_worth", label: "Objectif patrimoine", amount: 500000, month: "2035-06", shared: false, keeps_value: true,
        notary_rate: null, loan: null, sale: null,
      } }],
      ["set_pinned_project", { pin: { project_profile_id: null, project_id: "p-1" } }],
    ]);
    expect(invokeMock).not.toHaveBeenCalledWith("set_ultimate_target", expect.anything());
    expect(reload).toHaveBeenCalled();
  });

  it("an objective without a date: the project has no month", async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === "add_project" ? { id: "p-2" } : true));
    const onDone = vi.fn();
    renderWizard(onDone);
    start();
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));
    fireEvent.change(screen.getByLabelText(/Montant visé/i), { target: { value: "300 000" } });
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith("add_project", { project: expect.objectContaining({ amount: 300000, month: null }) });
    expect(invokeMock).toHaveBeenCalledWith("set_pinned_project", { pin: { project_profile_id: null, project_id: "p-2" } });
  });

  /** Jusqu'à l'étape objectif, montant saisi. */
  const toObjective = (amount = "500 000") => {
    start();
    fireEvent.click(screen.getByRole("button", { name: /Continuer/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Passer$/i }));
    fireEvent.change(screen.getByLabelText(/Montant visé/i), { target: { value: amount } });
  };
  const count = (cmd: string) => invokeMock.mock.calls.filter(([c]) => c === cmd).length;

  it("pin refused: says the project exists but isn't pinned; « Terminer » again only pins, never creates a second project", async () => {
    let pinFails = true;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "add_project") return { id: "p-1" };
      if (cmd === "set_pinned_project" && pinFails) throw new Error("réseau");
      return true;
    });
    const onDone = vi.fn();
    renderWizard(onDone);
    toObjective();
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Projet créé, pas mis en tête. Réessaie.");
    expect(onDone).not.toHaveBeenCalled();

    pinFails = false;
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(count("add_project")).toBe(1);
    expect(invokeMock.mock.calls.filter(([c]) => c === "set_pinned_project")).toEqual([
      ["set_pinned_project", { pin: { project_profile_id: null, project_id: "p-1" } }],
      ["set_pinned_project", { pin: { project_profile_id: null, project_id: "p-1" } }],
    ]);
  });

  it("creation refused: says nothing was saved, onDone waits; the retry creates it", async () => {
    let addFails = true;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "add_project") {
        if (addFails) throw new Error("réseau");
        return { id: "p-3" };
      }
      return true;
    });
    const onDone = vi.fn();
    renderWizard(onDone);
    toObjective();
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("L'objectif n'a pas été enregistré. Réessaie.");
    expect(count("set_pinned_project")).toBe(0);
    expect(onDone).not.toHaveBeenCalled();

    addFails = false;
    fireEvent.click(screen.getByRole("button", { name: /Terminer/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(count("add_project")).toBe(2);
    expect(invokeMock).toHaveBeenCalledWith("set_pinned_project", { pin: { project_profile_id: null, project_id: "p-3" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a double click (or a double submit) creates one project only", async () => {
    let created!: (p: { id: string }) => void;
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "add_project" ? new Promise((resolve) => { created = resolve; }) : Promise.resolve(true));
    const onDone = vi.fn();
    renderWizard(onDone);
    toObjective();
    const finish = screen.getByRole("button", { name: /Terminer/i });
    fireEvent.click(finish);
    fireEvent.click(finish);
    fireEvent.submit(finish.closest("form")!);
    expect(count("add_project")).toBe(1);
    created({ id: "p-4" });
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(count("add_project")).toBe(1);
    expect(count("set_pinned_project")).toBe(1);
  });
});
