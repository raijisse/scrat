import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Sidebar } from "../Sidebar";
import type { ComponentProps } from "react";

function renderAt(path: string, extra?: Partial<ComponentProps<typeof Sidebar>>) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar profiles={[]} currentProfile="" onProfileSwitch={() => {}} {...extra} />
    </MemoryRouter>,
  );
}

describe("Sidebar", () => {
  it("renders the five new nav items", () => {
    renderAt("/");
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Actions & Fonds")).toBeInTheDocument();
    expect(screen.getByText("Livrets")).toBeInTheDocument();
    expect(screen.getByText("Immobilier")).toBeInTheDocument();
    expect(screen.getByText("Objectifs")).toBeInTheDocument();
  });

  it("does not show Comptes or Portfolio nav items", () => {
    renderAt("/");
    expect(screen.queryByText("Comptes")).not.toBeInTheDocument();
    expect(screen.queryByText("Portfolio")).not.toBeInTheDocument();
  });

  it("does not show Patrimoine nav item", () => {
    renderAt("/");
    // Le test vise la ROUTE /patrimoine, supprimée. Depuis le regroupement de
    // la nav, « Patrimoine » est aussi l'intitulé d'un groupe — on interroge
    // donc les liens, ce qui est de toute façon plus proche de l'intention.
    expect(screen.queryByRole("link", { name: /Patrimoine/ })).not.toBeInTheDocument();
  });

  it("marks the Dashboard item as active on /", () => {
    renderAt("/");
    const link = screen.getByText("Dashboard").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("marks the Actions & Fonds item as active on /investissements", () => {
    renderAt("/investissements");
    const link = screen.getByText("Actions & Fonds").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("marks the Immobilier item as active on /immobilier", () => {
    renderAt("/immobilier");
    const link = screen.getByText("Immobilier").closest("a");
    expect(link).toHaveClass("sidebar-item-active");
  });

  it("no longer renders an Ajouter button", () => {
    renderAt("/");
    expect(screen.queryByRole("button", { name: /Ajouter/i })).toBeNull();
  });

  describe("refresh button", () => {
    it("is absent when onRefresh is not provided", () => {
      renderAt("/");
      expect(screen.queryByRole("button", { name: /rafraîchir/i })).not.toBeInTheDocument();
    });

    it("calls onRefresh on click", () => {
      const onRefresh = vi.fn();
      renderAt("/", { onRefresh });
      fireEvent.click(screen.getByRole("button", { name: /rafraîchir/i }));
      expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it("is disabled while loading", () => {
      renderAt("/", { onRefresh: () => {}, loading: true });
      expect(screen.getByRole("button", { name: /rafraîchir/i })).toBeDisabled();
    });
  });

  // La recherche et la confidentialité ont migré dans la Topbar, où elles sont
  // globales — ici elles se lisaient comme des réglages de la navigation.
  // Leurs tests ont suivi : cf. Topbar.test.tsx.

  it("shows the Réglages nav item", () => {
    renderAt("/");
    expect(screen.getByText("Réglages")).toBeInTheDocument();
  });

  it("affiche le mot-symbole en casse normale, pas l'ancien SCRAT capitalisé", () => {
    renderAt("/");
    expect(screen.queryByText("SCRAT")).not.toBeInTheDocument();
    expect(screen.getByText("Scrat")).toBeInTheDocument();
  });

  it("garde la bascule de thème dans l'en-tête", () => {
    renderAt("/");
    expect(screen.getByRole("button", { name: /Thème/i })).toBeInTheDocument();
  });

  describe("add profile", () => {
    it("is absent when onAddProfile is not provided", () => {
      renderAt("/");
      expect(screen.queryByRole("button", { name: /ajouter un profil/i })).not.toBeInTheDocument();
    });

    it("reveals a prénom input on click, then calls onAddProfile with the typed name", async () => {
      const onAddProfile = vi.fn().mockResolvedValue(undefined);
      renderAt("/", { onAddProfile });
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));

      const input = screen.getByPlaceholderText("Prénom");
      fireEvent.change(input, { target: { value: "Eva" } });
      fireEvent.click(screen.getByRole("button", { name: /^ajouter$/i }));

      expect(onAddProfile).toHaveBeenCalledWith("Eva");
      // Succès : le formulaire se referme (retour au bouton "Ajouter un profil").
      await waitFor(() => expect(screen.getByRole("button", { name: /ajouter un profil/i })).toBeInTheDocument());
    });

    it("does not call onAddProfile with an empty/blank name", () => {
      const onAddProfile = vi.fn();
      renderAt("/", { onAddProfile });
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));
      fireEvent.click(screen.getByRole("button", { name: /^ajouter$/i }));
      expect(onAddProfile).not.toHaveBeenCalled();
    });

    it("cancel closes the form without calling onAddProfile", () => {
      const onAddProfile = vi.fn();
      renderAt("/", { onAddProfile });
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));
      fireEvent.change(screen.getByPlaceholderText("Prénom"), { target: { value: "Eva" } });
      fireEvent.click(screen.getByRole("button", { name: /annuler/i }));

      expect(onAddProfile).not.toHaveBeenCalled();
      expect(screen.queryByPlaceholderText("Prénom")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /ajouter un profil/i })).toBeInTheDocument();
    });

    it("on rejection (e.g. duplicate id from the server), keeps the form open and shows an inline error", async () => {
      const onAddProfile = vi.fn().mockRejectedValue("Un profil avec cet identifiant existe déjà");
      renderAt("/", { onAddProfile });
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));
      fireEvent.change(screen.getByPlaceholderText("Prénom"), { target: { value: "Eva" } });
      fireEvent.click(screen.getByRole("button", { name: /^ajouter$/i }));

      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/impossible d'ajouter le profil/i));
      // Le formulaire reste ouvert avec la saisie intacte, pas de retour silencieux.
      expect(screen.getByPlaceholderText("Prénom")).toHaveValue("Eva");
    });
  });

  describe("cumul de profils", () => {
    const profiles = [
      { id: "regis", name: "Régis", color: "#a78bfa" },
      { id: "eva", name: "Eva", color: "#34d399" },
    ];

    it("clic sur le nom → onProfileSwitch, pas onToggleCumul", () => {
      const onProfileSwitch = vi.fn();
      const onToggleCumul = vi.fn();
      renderAt("/", { profiles, currentProfile: "regis", onProfileSwitch, onToggleCumul, cumulProfiles: ["regis"] });
      fireEvent.click(screen.getByRole("button", { name: /Eva/ }));
      expect(onProfileSwitch).toHaveBeenCalledWith("eva");
      expect(onToggleCumul).not.toHaveBeenCalled();
    });

    it("case « Cumuler Eva » → onToggleCumul(eva)", () => {
      const onProfileSwitch = vi.fn();
      const onToggleCumul = vi.fn();
      renderAt("/", { profiles, currentProfile: "regis", onProfileSwitch, onToggleCumul, cumulProfiles: ["regis"] });
      fireEvent.click(screen.getByRole("checkbox", { name: "Cumuler Eva" }));
      expect(onToggleCumul).toHaveBeenCalledWith("eva");
      expect(onProfileSwitch).not.toHaveBeenCalled();
    });

    it("⌘-clic sur le nom → onToggleCumul, pas onProfileSwitch", () => {
      const onProfileSwitch = vi.fn();
      const onToggleCumul = vi.fn();
      renderAt("/", { profiles, currentProfile: "regis", onProfileSwitch, onToggleCumul, cumulProfiles: ["regis"] });
      fireEvent.click(screen.getByRole("button", { name: /Eva/ }), { metaKey: true });
      expect(onToggleCumul).toHaveBeenCalledWith("eva");
      expect(onProfileSwitch).not.toHaveBeenCalled();
    });

    it("la case du profil courant est cochée et désactivée", () => {
      renderAt("/", { profiles, currentProfile: "regis", onToggleCumul: () => {}, cumulProfiles: ["regis"] });
      const box = screen.getByRole("checkbox", { name: "Cumuler Régis" });
      expect(box).toBeChecked();
      expect(box).toBeDisabled();
      expect(screen.getByRole("checkbox", { name: "Cumuler Eva" })).not.toBeChecked();
    });

    it("les profils de cumulProfiles sont marqués", () => {
      const { container } = renderAt("/", { profiles, currentProfile: "regis", onToggleCumul: () => {}, cumulProfiles: ["regis", "eva"] });
      expect(container.querySelectorAll(".sidebar-profile-cumul")).toHaveLength(2);
      expect(screen.getByRole("checkbox", { name: "Cumuler Eva" })).toBeChecked();
    });
  });
});
