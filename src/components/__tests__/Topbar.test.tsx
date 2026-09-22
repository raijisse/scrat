import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Topbar } from "../Topbar";
import { PrivacyProvider } from "../../PrivacyContext";

describe("Topbar", () => {
  it("porte data-tauri-drag-region (barre de titre Overlay → seule poignée de déplacement)", () => {
    // Régression du bug « fenêtre indéplaçable » : en titleBarStyle Overlay la
    // webview intercepte la bande du haut ; sans cet attribut, macOS n'a plus
    // aucune zone de drag (cf. d3fcc2b qui supposait à tort une bande native).
    const { container } = render(
      <MemoryRouter>
        <Topbar />
      </MemoryRouter>,
    );
    const bar = container.querySelector(".topbar");
    expect(bar).toBeTruthy();
    expect(bar!.hasAttribute("data-tauri-drag-region")).toBe(true);
  });

  describe("fil d'ariane", () => {
    it("lie tous les maillons sauf le dernier — on ne se lie pas à la page où l'on est", () => {
      render(
        <MemoryRouter>
          <Topbar crumbs={[{ label: "Dashboard", to: "/" }, { label: "Actions & Fonds", to: "/investissements" }, { label: "PEA" }]} />
        </MemoryRouter>,
      );
      expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Actions & Fonds" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "PEA" })).not.toBeInTheDocument();
      expect(screen.getByText("PEA")).toHaveAttribute("aria-current", "page");
    });
  });

  // Recherche et confidentialité ont migré de la Sidebar vers ici : elles sont
  // globales, pas des réglages de la navigation.
  describe("actions globales", () => {
    beforeEach(() => localStorage.clear());

    it("n'affiche pas la recherche sans onSearchClick", () => {
      render(<MemoryRouter><PrivacyProvider><Topbar /></PrivacyProvider></MemoryRouter>);
      expect(screen.queryByTitle(/Aller à/i)).not.toBeInTheDocument();
    });

    it("appelle onSearchClick au clic", () => {
      const onSearchClick = vi.fn();
      render(<MemoryRouter><PrivacyProvider><Topbar onSearchClick={onSearchClick} /></PrivacyProvider></MemoryRouter>);
      fireEvent.click(screen.getByTitle(/Aller à/i));
      expect(onSearchClick).toHaveBeenCalledTimes(1);
    });

    it("porte la bascule de confidentialité", () => {
      render(<MemoryRouter><PrivacyProvider><Topbar /></PrivacyProvider></MemoryRouter>);
      expect(screen.getByRole("button", { name: /masquer les montants|afficher les montants/i })).toBeInTheDocument();
    });
  });
});