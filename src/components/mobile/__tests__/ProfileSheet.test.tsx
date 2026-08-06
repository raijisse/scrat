import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const switchProfile = vi.fn();
const addProfile = vi.fn().mockResolvedValue(undefined);
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }, { id: "eva", name: "Eva", color: "#34d399" }],
  currentProfile: "regis", switchProfile, addProfile,
}) }));

import { ProfileSheet } from "../ProfileSheet";

beforeEach(() => { switchProfile.mockClear(); addProfile.mockClear(); });

describe("ProfileSheet", () => {
  it("liste les profils et bascule au clic", () => {
    const onClose = vi.fn();
    render(<ProfileSheet open onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: /profil/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /eva/i }));
    expect(switchProfile).toHaveBeenCalledWith("eva");
    expect(onClose).toHaveBeenCalled();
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
  });
});
