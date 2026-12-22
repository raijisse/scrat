import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TourProvider } from "../../components/tour/TourProvider";
import { TourPanel } from "../../components/tour/TourPanel";
import type { ScopeValue } from "../../ScopeContext";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const reload = vi.fn();
vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    currency: "EUR", reload, currentProfile: "regis", profiles: [{ id: "regis", name: "Régis", color: "#000" }],
    households: [], accounts: [], entries: [], refreshProfiles: vi.fn(), addProfile: vi.fn(),
  }),
}));
let scopeValue: Partial<ScopeValue> | null = null;
vi.mock("../../ScopeContext", async (orig) => {
  const real = await orig<typeof import("../../ScopeContext")>();
  return {
    ...real,
    useScope: () => scopeValue ?? real.useScope(),
    // Même contrat que le vrai hook, branché sur le périmètre simulé.
    useWriteProfile: () =>
      scopeValue?.isFoyer
        ? { canWrite: false, profileId: null, reason: "foyer", chooseLabel: real.CHOOSE_PROFILE_LABEL, chooseProfile: () => scopeValue?.openChooser?.() }
        : real.useWriteProfile(),
  };
});

import { SettingsPage } from "../SettingsPage";
import { OWNER_ACCESS, setAccess } from "../../utils/access";

const renderPage = () =>
  render(<MemoryRouter><TourProvider><SettingsPage /><TourPanel /></TourProvider></MemoryRouter>);

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(true);
  reload.mockReset();
  localStorage.clear();
  scopeValue = null;
  document.documentElement.removeAttribute("data-theme");
});

/** Texte de la page hors cartes « Agent IA » : leur mode d'emploi cite Tailscale. */
function textWithoutAgent(): string {
  const body = document.body.cloneNode(true) as HTMLElement;
  body.querySelectorAll('[aria-labelledby^="agent-"]').forEach((n) => n.remove());
  return body.textContent ?? "";
}

describe("SettingsPage", () => {
  it("sections en cartes : profils, foyer fiscal, partage, données, apparence, comparaison, devise, serveur, aide", () => {
    renderPage();
    for (const title of ["Profils", "Foyer fiscal", "Partage", "Données", "Apparence", "Comparaison", "Devise", "Serveur", "Aide"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    // Cible de « Importer un CSV » (accueil).
    expect(screen.getByRole("heading", { name: "Données" }).closest("#donnees")).not.toBeNull();
    // Plus de doublon de l'œil : le masquage est dans l'en-tête.
    expect(screen.queryByRole("switch", { name: /masquer les montants/i })).toBeNull();
  });

  it("lien de partage : seulement ce qui touche l'appareil", () => {
    setAccess({ owner: false, profileIds: ["regis"], householdId: null });
    try {
      renderPage();
      for (const title of ["Apparence", "Comparaison", "Serveur", "Aide"]) {
        expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
      }
      for (const title of ["Profils", "Foyer fiscal", "Partage", "Données", "Devise"]) {
        expect(screen.queryByRole("heading", { name: title })).toBeNull();
      }
    } finally {
      setAccess(OWNER_ACCESS);
    }
  });

  it("l'indice de comparaison se choisit ici, propre à l'appareil", () => {
    renderPage();
    const seg = screen.getByRole("tablist", { name: "Indice de comparaison" });
    fireEvent.click(within(seg).getByRole("tab", { name: "S&P 500" }));
    expect(localStorage.getItem("scrat.benchmark")).toBe("PSP5.PA");
  });

  // La charte fixe la police : plus de sélecteur, et une ancienne préférence
  // stockée ne doit plus rien poser en inline sur <html>.
  it("ne propose plus de choix de police et ignore l'ancienne clé scrat-font", () => {
    localStorage.setItem("scrat-font", "inter");
    renderPage();
    expect(screen.queryByLabelText("Police")).not.toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue("--font-family")).toBe("");
  });

  it("thème et taille : segments pleine largeur, appliqués tout de suite", () => {
    renderPage();
    fireEvent.click(within(screen.getByRole("tablist", { name: "Thème" })).getByRole("tab", { name: "Sombre" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
    const size = screen.getByRole("tablist", { name: "Taille de l'interface" });
    expect(size).toHaveClass("ui-seg--block");
    fireEvent.click(within(size).getByRole("tab", { name: "Grand" }));
    expect(localStorage.getItem("scrat-ui-scale")).toBe("grand");
  });

  it("style : Classique, Épuré, Journal ; Classique coché par défaut, le choix est appliqué et retenu", () => {
    document.documentElement.removeAttribute("data-style");
    renderPage();
    const seg = screen.getByRole("tablist", { name: "Style" });
    expect(seg).toHaveClass("ui-seg--block");
    expect(within(seg).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Classique", "Épuré", "Journal"]);
    expect(within(seg).getByRole("tab", { name: "Classique" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(within(seg).getByRole("tab", { name: "Journal" }));
    expect(document.documentElement.getAttribute("data-style")).toBe("journal");
    expect(localStorage.getItem("scrat-style")).toBe("journal");
    expect(within(seg).getByRole("tab", { name: "Journal" })).toHaveAttribute("aria-selected", "true");
  });

  it("thème « Auto » : proposé, coché sans choix enregistré, et retenu", () => {
    renderPage();
    const seg = screen.getByRole("tablist", { name: "Thème" });
    expect(within(seg).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Clair", "Sombre", "Auto"]);
    expect(within(seg).getByRole("tab", { name: "Auto" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(within(seg).getByRole("tab", { name: "Sombre" }));
    fireEvent.click(within(seg).getByRole("tab", { name: "Auto" }));
    expect(localStorage.getItem("scrat-theme")).toBe("auto");
  });

  it("changer la devise appelle set_currency puis recharge ; le texte dit ce qui est converti", async () => {
    renderPage();
    expect(screen.queryByText(/Affichage seul/)).toBeNull();
    expect(screen.getByRole("button", { name: "Devise du profil : définition" })).toHaveAttribute("title", "Les cours étrangers sont convertis, pas les soldes saisis.");
    fireEvent.change(screen.getByLabelText("Devise du profil"), { target: { value: "USD" } });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_currency", { currency: "USD" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("en vue foyer, la devise demande de choisir un profil", () => {
    const openChooser = vi.fn();
    scopeValue = { scope: { kind: "foyer", householdId: "f" }, isFoyer: true, household: null, members: [], foyers: [], setScope: vi.fn(), openChooser };
    renderPage();
    expect(screen.queryByLabelText("Devise du profil")).toBeNull();
    fireEvent.click(within(screen.getByRole("heading", { name: "Devise" }).closest("section")!).getByRole("button", { name: "Choisir le profil" }));
    expect(openChooser).toHaveBeenCalled();
  });

  it("dans le navigateur, le serveur est le site : on peut s'y déconnecter, sans parler de Mac", () => {
    renderPage();
    expect(screen.getByRole("button", { name: "Se déconnecter" })).toBeInTheDocument();
    expect(textWithoutAgent()).not.toMatch(/Mac|Tailscale/);
  });

  it("« Revoir la visite » relance la visite guidée", () => {
    renderPage();
    const btn = screen.getByRole("button", { name: "Revoir la visite" });
    expect(btn).toHaveAttribute("data-tour", "settings-replay");
    fireEvent.click(btn);
    expect(screen.getByText("Accueil, ta vue d'ensemble")).toBeInTheDocument();
  });

  it("affiche la version", () => {
    renderPage();
    expect(screen.getByText(/^Scrat \d+\.\d+\.\d+$/)).toBeInTheDocument();
  });
});
