import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const switchProfile = vi.fn();
const addProfile = vi.fn().mockResolvedValue(undefined);
const toggleProfileInCumul = vi.fn();
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }, { id: "eva", name: "Eva", color: "#34d399" }],
  currentProfile: "regis", switchProfile, addProfile,
  cumulProfiles: ["regis"], toggleProfileInCumul,
}) }));

import { ProfileSheet } from "../ProfileSheet";

beforeEach(() => { switchProfile.mockClear(); addProfile.mockClear(); toggleProfileInCumul.mockClear(); });

describe("ProfileSheet", () => {
  it("liste les profils et bascule au clic", () => {
    const onClose = vi.fn();
    render(<ProfileSheet open onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: /profil/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /eva/i }));
    expect(switchProfile).toHaveBeenCalledWith("eva");
    expect(onClose).toHaveBeenCalled();
  });

  describe("cumul de profils", () => {
    it("tap sur la case → toggleProfileInCumul, la feuille reste ouverte", () => {
      const onClose = vi.fn();
      render(<ProfileSheet open onClose={onClose} />);
      fireEvent.click(screen.getByRole("checkbox", { name: "Cumuler Eva" }));
      expect(toggleProfileInCumul).toHaveBeenCalledWith("eva");
      expect(switchProfile).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("la case du profil courant est cochée et désactivée", () => {
      render(<ProfileSheet open onClose={() => {}} />);
      const box = screen.getByRole("checkbox", { name: "Cumuler Régis" });
      expect(box).toBeChecked();
      expect(box).toBeDisabled();
      expect(screen.getByRole("checkbox", { name: "Cumuler Eva" })).not.toBeChecked();
    });

    it("la case est enveloppée d'une zone tactile ≥ 44px (label cliquable)", () => {
      render(<ProfileSheet open onClose={() => {}} />);
      const hit = screen.getByRole("checkbox", { name: "Cumuler Eva" }).parentElement!;
      expect(hit.tagName).toBe("LABEL");
      expect(hit).toHaveClass("profile-row-cumul-hit");
      fireEvent.click(hit);
      expect(toggleProfileInCumul).toHaveBeenCalledWith("eva");
    });
  });

  describe("ajout de profil", () => {
    it("révèle un champ prénom et appelle addProfile avec le nom saisi", async () => {
      const onClose = vi.fn();
      render(<ProfileSheet open onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));

      const input = screen.getByPlaceholderText("Prénom");
      fireEvent.change(input, { target: { value: "Léa" } });
      fireEvent.click(screen.getByRole("button", { name: /^ajouter$/i }));

      await waitFor(() => expect(addProfile).toHaveBeenCalledWith("Léa"));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it("n'appelle pas addProfile avec un nom vide", () => {
      render(<ProfileSheet open onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));
      fireEvent.click(screen.getByRole("button", { name: /^ajouter$/i }));
      expect(addProfile).not.toHaveBeenCalled();
    });

    it("annuler referme le formulaire sans appeler addProfile", () => {
      render(<ProfileSheet open onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));
      fireEvent.change(screen.getByPlaceholderText("Prénom"), { target: { value: "Léa" } });
      fireEvent.click(screen.getByRole("button", { name: /annuler/i }));

      expect(addProfile).not.toHaveBeenCalled();
      expect(screen.queryByPlaceholderText("Prénom")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /ajouter un profil/i })).toBeInTheDocument();
    });

    it("ignore un second tap pendant l'envoi (garde anti double-submit)", async () => {
      let resolveAdd: () => void = () => {};
      addProfile.mockImplementation(() => new Promise<void>((resolve) => { resolveAdd = resolve; }));
      const onClose = vi.fn();
      render(<ProfileSheet open onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));
      fireEvent.change(screen.getByPlaceholderText("Prénom"), { target: { value: "Léa" } });

      const confirmBtn = screen.getByRole("button", { name: /^ajouter$/i });
      fireEvent.click(confirmBtn); // 1er tap : lance l'envoi
      expect(confirmBtn).toBeDisabled();
      fireEvent.click(confirmBtn); // 2e tap (double-tap rapide) : ignoré
      fireEvent.submit(screen.getByPlaceholderText("Prénom").closest("form")!); // re-entrée directe du submit

      expect(addProfile).toHaveBeenCalledTimes(1);

      resolveAdd();
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it("un échec (id dupliqué côté serveur, lien offline…) garde la feuille ouverte et affiche une erreur", async () => {
      addProfile.mockRejectedValue("Un profil avec cet identifiant existe déjà");
      const onClose = vi.fn();
      render(<ProfileSheet open onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: /ajouter un profil/i }));
      fireEvent.change(screen.getByPlaceholderText("Prénom"), { target: { value: "Léa" } });
      fireEvent.click(screen.getByRole("button", { name: /^ajouter$/i }));

      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/impossible d'ajouter le profil/i));
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByPlaceholderText("Prénom")).toHaveValue("Léa");
      expect(screen.getByRole("button", { name: /^ajouter$/i })).not.toBeDisabled();
    });
  });
});
