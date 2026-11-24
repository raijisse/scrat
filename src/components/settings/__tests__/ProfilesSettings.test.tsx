import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Household, Profile } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const refreshProfiles = vi.fn().mockResolvedValue(undefined);
const addProfile = vi.fn().mockResolvedValue(undefined);
const createProfile = vi.fn().mockResolvedValue({ id: "zoe", name: "Zoé", color: "#000" });
let appData = {
  profiles: [] as Profile[], currentProfile: "alice", households: [] as Household[],
  refreshProfiles, addProfile, createProfile,
};
vi.mock("../../../AppDataContext", () => ({ useAppData: () => appData }));

import { ProfilesSettings } from "../ProfilesSettings";

const ALICE = { id: "alice", name: "Alice", color: "#7c3aed" };
const BOB = { id: "bob", name: "Bob", color: "#f472b6" };

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(true);
  refreshProfiles.mockClear();
  addProfile.mockClear();
  createProfile.mockClear();
  appData = { ...appData, profiles: [ALICE, BOB], currentProfile: "alice", households: [] };
});

const row = (name: string) => screen.getByTestId(`profile-row-${name}`);

describe("ProfilesSettings", () => {
  it("« Cet appareil » : la personne de l'appareil, qui ne suit pas le profil ouvert", () => {
    localStorage.setItem("scrat:deviceOwner", "bob");
    render(<ProfilesSettings />);
    const select = screen.getByLabelText("Cet appareil") as HTMLSelectElement;
    expect(select.value).toBe("bob");
    fireEvent.change(select, { target: { value: "alice" } });
    expect(localStorage.getItem("scrat:deviceOwner")).toBe("alice");
    expect(select.value).toBe("alice");
    localStorage.clear();
  });

  it("liste les profils et signale celui qui est ouvert", () => {
    render(<ProfilesSettings />);
    expect(within(row("alice")).getByText("Alice")).toBeInTheDocument();
    expect(within(row("alice")).getByText(/ouvert/i)).toBeInTheDocument();
    expect(within(row("bob")).queryByText(/ouvert/i)).toBeNull();
  });

  it("renomme un profil (nom affiché seulement) puis relit la liste", async () => {
    render(<ProfilesSettings />);
    fireEvent.click(within(row("bob")).getByRole("button", { name: /Renommer/i }));
    const input = within(row("bob")).getByLabelText(/Nouveau nom/i);
    fireEvent.change(input, { target: { value: "Bobby" } });
    fireEvent.click(within(row("bob")).getByRole("button", { name: /Enregistrer/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("rename_profile", { profileId: "bob", name: "Bobby" }));
    await waitFor(() => expect(refreshProfiles).toHaveBeenCalled());
  });

  it("suppression : confirmation forte — il faut retaper le nom", async () => {
    render(<ProfilesSettings />);
    fireEvent.click(within(row("bob")).getByRole("button", { name: /Supprimer/i }));
    const confirm = screen.getByRole("button", { name: /Confirmer la suppression/i });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Tape « Bob »/i), { target: { value: "bo" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Tape « Bob »/i), { target: { value: "Bob" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_profile", { profileId: "bob" }));
    await waitFor(() => expect(refreshProfiles).toHaveBeenCalled());
    expect(await screen.findByText(/_trash|corbeille/i)).toBeInTheDocument();
  });

  it("le dernier profil ne peut pas être supprimé", () => {
    appData = { ...appData, profiles: [ALICE] };
    render(<ProfilesSettings />);
    expect(within(row("alice")).getByRole("button", { name: /Supprimer/i })).toBeDisabled();
  });

  it("prévient quand un foyer fiscal cite le profil", () => {
    appData = {
      ...appData,
      households: [{ id: "h", label: "Foyer", parts: 2, declarants: [{ profile_id: "bob", taxable_income: 1 }], mutualize_ceilings: false } as unknown as Household],
    };
    render(<ProfilesSettings />);
    fireEvent.click(within(row("bob")).getByRole("button", { name: /Supprimer/i }));
    expect(screen.getByText(/foyer fiscal/i)).toBeInTheDocument();
  });

  it("affiche l'erreur renvoyée par le serveur", async () => {
    invokeMock.mockRejectedValueOnce(new Error("Impossible de supprimer le dernier profil"));
    render(<ProfilesSettings />);
    fireEvent.click(within(row("bob")).getByRole("button", { name: /Supprimer/i }));
    fireEvent.change(screen.getByLabelText(/Tape « Bob »/i), { target: { value: "Bob" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirmer la suppression/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/dernier profil/);
  });

  it("ajoute un profil sans quitter les Réglages (pas de bascule vers le nouveau profil)", async () => {
    // Régression : addProfile basculait sur le profil vide, ce qui ouvrait la
    // mise en place puis l'accueil ; ici on reste sur Réglages.
    render(<ProfilesSettings />);
    fireEvent.change(screen.getByLabelText(/Ajouter un profil/i), { target: { value: "Zoé" } });
    fireEvent.click(screen.getByRole("button", { name: /^Ajouter$/i }));
    await waitFor(() => expect(createProfile).toHaveBeenCalledWith("Zoé", { switchTo: false }));
    expect(addProfile).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent(/« Zoé » ajouté/);
  });
});
