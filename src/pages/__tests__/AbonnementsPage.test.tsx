import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Profile, Subscription } from "../../types";
import type { ScopeValue } from "../../ScopeContext";

const reload = vi.fn();
const invoke = vi.fn();
const CAMILLE: Profile = { id: "camille", name: "Camille", color: "#000" };
const SAM: Profile = { id: "sam", name: "Sam", color: "#000" };

const sub = (id: string, label: string, amount: number, every_months: number, debit_date: string, shared = false): Subscription => ({
  id, label, amount, every_months, debit_date, shared, modified_at: "2026-11-01T00:00:00Z",
});

/** Foyer : ids préfixés par le profil qui porte l'abonnement. */
const FOYER_SUBS = [
  sub("camille:box", "Box fibre", 40, 1, "2026-11-05", true),
  sub("camille:spotify", "Spotify Famille", 18, 1, "2026-11-21"),
  sub("sam:deezer", "Deezer", 12, 1, "2026-11-03"),
  sub("sam:prime", "Amazon Prime", 70, 12, "2026-12-14"),
  sub("sam:auto", "Assurance auto", 186, 3, "2026-10-15"),
];

let appData: Record<string, unknown>;
let scopeValue: Partial<ScopeValue>;
let offline = false;

vi.mock("../../AppDataContext", () => ({ useAppData: () => appData }));
vi.mock("../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle: vi.fn() }) }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => scopeValue,
}));
vi.mock("../../utils/offline", async (orig) => ({
  ...(await orig<typeof import("../../utils/offline")>()),
  useWritesLocked: () => offline,
}));
vi.mock("../../invoke-adapter", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

import { AbonnementsPage } from "../AbonnementsPage";

const foyerScope = (): Partial<ScopeValue> => ({
  scope: { kind: "foyer", householdId: "foyer" }, isFoyer: true, members: [CAMILLE, SAM],
});
const profileScope = (id: string): Partial<ScopeValue> => ({ scope: { kind: "profile", id }, isFoyer: false, members: [] });

const renderPage = () => render(<MemoryRouter><AbonnementsPage /></MemoryRouter>);
/** Le texte sans espaces : <Money> pose « € » dans un élément à part. */
const text = (el: HTMLElement) => el.textContent!.replace(/\s/g, "");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 27, 10));
  appData = {
    everLoaded: true, profiles: [CAMILLE, SAM], profilesLoaded: true, currentProfile: "camille", currency: "EUR", reload,
    subscriptions: FOYER_SUBS,
  };
  scopeValue = foyerScope();
  offline = false;
  invoke.mockReset();
  reload.mockReset();
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("AbonnementsPage — coût", () => {
  it("coût par an et par mois, puis qui paie : chacun, et le commun", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Abonnements" })).toBeInTheDocument();
    // 480 + 216 + 144 + 70 + 744 = 1 654 € par an, 137,83 € par mois.
    const hero = screen.getByRole("region", { name: "Coût des abonnements" });
    expect(text(hero)).toMatch(/1654€paran/);
    expect(text(hero)).toMatch(/138€parmois/);
    const legend = within(hero).getByRole("list");
    expect(within(legend).getAllByRole("listitem").map(text)).toEqual(["Camille216€", "Sam958€", "Commun480€"]);
  });

  it("vue profil : pas de barre « qui paie » quand tout est à ce profil", () => {
    scopeValue = profileScope("sam");
    appData.subscriptions = [sub("deezer", "Deezer", 12, 1, "2026-11-03")];
    renderPage();
    const hero = screen.getByRole("region", { name: "Coût des abonnements" });
    expect(text(hero)).toMatch(/144€paran/);
    expect(within(hero).queryByRole("list")).toBeNull();
  });
});

describe("AbonnementsPage — calendrier", () => {
  it("le mois en cours : ses prélèvements par date, et son total", () => {
    renderPage();
    const cal = screen.getByRole("region", { name: "novembre 2026" });
    expect(text(within(cal).getByTestId("abo-month-total"))).toBe("70€");
    const days = within(cal).getAllByRole("listitem").filter((li) => li.dataset.date);
    expect(days.map((d) => [d.dataset.date, within(d).getAllByRole("button").map((b) => b.dataset.label)])).toEqual([
      ["2026-11-03", ["Deezer"]],
      ["2026-11-05", ["Box fibre"]],
      ["2026-11-21", ["Spotify Famille"]],
    ]);
  });

  it("la bande de douze mois montre les mois chargés ; un clic ouvre le mois", () => {
    renderPage();
    const strip = screen.getByRole("group", { name: "Douze mois" });
    const months = within(strip).getAllByRole("button");
    expect(months).toHaveLength(12);
    expect(months[0]).toHaveAttribute("aria-pressed", "true");
    // Décembre : 70 € mensuels + Prime ; janvier : + l'assurance auto du trimestre.
    expect(months[1]).toHaveAccessibleName(/décembre 2026 : 140\s€/);
    expect(months[2]).toHaveAccessibleName(/janvier 2027 : 256\s€/);
    fireEvent.click(months[1]);
    const cal = screen.getByRole("region", { name: "décembre 2026" });
    expect(within(cal).getByRole("button", { name: /Amazon Prime/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mois précédent" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Mois précédent" }));
    expect(screen.getByRole("button", { name: "Mois précédent" })).toBeDisabled();
  });
});

describe("AbonnementsPage — tous", () => {
  it("tous les abonnements, du plus cher au moins cher sur un an", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Tous" }));
    const list = screen.getByRole("list", { name: "Tous les abonnements" });
    expect(within(list).getAllByRole("button").map((b) => b.dataset.label)).toEqual([
      "Assurance auto", "Box fibre", "Spotify Famille", "Deezer", "Amazon Prime",
    ]);
    expect(text(within(list).getByRole("button", { name: /Assurance auto/ }))).toMatch(/744€paran/);
  });
});

describe("AbonnementsPage — saisie", () => {
  it("une phrase remplit le formulaire ; enregistrer l'ajoute chez la personne de l'appareil", async () => {
    invoke.mockResolvedValue(sub("x", "Canal+", 24.99, 1, "2026-12-03"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    const sheet = screen.getByRole("dialog");
    fireEvent.change(within(sheet).getByLabelText("En une phrase"), { target: { value: "Canal+ 24,99 le 3" } });
    expect(within(sheet).getByLabelText("Nom")).toHaveValue("Canal+");
    expect(within(sheet).getByLabelText("Montant")).toHaveValue("24,99");
    expect(within(sheet).getByLabelText("Jour")).toHaveValue("3");
    fireEvent.click(within(sheet).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("add_subscription", {
      profileId: "camille",
      subscription: { label: "Canal+", amount: 24.99, every_months: 1, debit_date: "2026-12-03", shared: false },
    }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("un abonnement annuel et commun, saisi en foyer pour Sam", async () => {
    invoke.mockResolvedValue(sub("x", "Antivirus", 49.99, 12, "2027-03-03", true));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    const sheet = screen.getByRole("dialog");
    fireEvent.change(within(sheet).getByLabelText("En une phrase"), { target: { value: "Antivirus 49,99 par an le 3 mars commun" } });
    expect(within(sheet).getByRole("tab", { name: "Commun" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(within(sheet).getByRole("tab", { name: "Sam" }));
    fireEvent.click(within(sheet).getByRole("tab", { name: "Commun" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("add_subscription", {
      profileId: "camille",
      subscription: { label: "Antivirus", amount: 49.99, every_months: 12, debit_date: "2027-03-03", shared: true },
    }));
  });

  it("modifier garde le profil et la date si le jour ne change pas ; supprimer se rattrape", async () => {
    invoke.mockResolvedValue(true);
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Tous" }));
    fireEvent.click(screen.getByRole("button", { name: /Deezer/ }));
    let sheet = screen.getByRole("dialog");
    expect(within(sheet).queryByLabelText("En une phrase")).toBeNull();
    expect(within(sheet).getByRole("tab", { name: "Sam" })).toHaveAttribute("aria-selected", "true");
    expect(within(sheet).queryByRole("tab", { name: "Camille" })).toBeNull();
    fireEvent.change(within(sheet).getByLabelText("Montant"), { target: { value: "12,99" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("update_subscription", {
      profileId: "sam", subscriptionId: "deezer",
      subscription: { label: "Deezer", amount: 12.99, every_months: 1, debit_date: "2026-11-03", shared: false },
    }));

    fireEvent.click(screen.getByRole("button", { name: /Deezer/ }));
    sheet = screen.getByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("delete_subscription", { profileId: "sam", subscriptionId: "deezer" }));
  });

  it("sans abonnement : un état vide qui propose d'en ajouter ; en lecture seule, rien à ajouter", () => {
    appData.subscriptions = [];
    const { unmount } = renderPage();
    expect(screen.getByText("Aucun abonnement")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Ajouter" }).length).toBeGreaterThan(0);
    unmount();
    offline = true;
    appData.subscriptions = FOYER_SUBS;
    renderPage();
    expect(screen.queryByRole("button", { name: "Ajouter" })).toBeNull();
    expect(screen.getByRole("button", { name: /Deezer/ })).toBeDisabled();
  });
});
