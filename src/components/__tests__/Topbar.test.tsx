import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PrivacyProvider } from "../../PrivacyContext";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({ profiles: [{ id: "camille", name: "Camille", color: "" }], currency: "EUR", addProfile: vi.fn() }),
}));

import { Topbar } from "../Topbar";

function renderBar(onSearchClick = () => {}) {
  return render(
    <MemoryRouter>
      <PrivacyProvider>
        <Topbar onSearchClick={onSearchClick} />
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

  it("pilule de périmètre, recherche et œil, chacun une cible de bouton", () => {
    renderBar();
    expect(screen.getByRole("button", { name: /^Périmètre/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rechercher" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Masquer les montants" })).toBeInTheDocument();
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
