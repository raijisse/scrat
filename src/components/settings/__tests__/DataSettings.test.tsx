import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Account, Entry } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const downloadJson = vi.fn();
vi.mock("../../../utils/fileIO", async (orig) => ({
  ...(await orig<typeof import("../../../utils/fileIO")>()),
  downloadJson: (...a: unknown[]) => downloadJson(...a),
}));
const reload = vi.fn().mockResolvedValue(undefined);
const refreshProfiles = vi.fn().mockResolvedValue(undefined);
let appData = {
  accounts: [] as Account[], entries: [] as Entry[], currency: "EUR",
  profiles: [{ id: "alice", name: "Alice", color: "#000" }], currentProfile: "alice",
  reload, refreshProfiles,
};
vi.mock("../../../AppDataContext", () => ({ useAppData: () => appData }));
let hidden = false;
vi.mock("../../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden, toggle: vi.fn() }) }));
let foyer = false;
const chooseProfile = vi.fn();
vi.mock("../../../ScopeContext", async (orig) => {
  const real = await orig<typeof import("../../../ScopeContext")>();
  return {
    ...real,
    useWriteProfile: () =>
      foyer
        ? { canWrite: false, profileId: null, reason: "foyer", chooseLabel: real.CHOOSE_PROFILE_LABEL, chooseProfile }
        : real.useWriteProfile(),
  };
});

import { DataSettings } from "../DataSettings";

const LIVRET = { id: "a1", label: "Livret A" } as unknown as Account;
const file = (name: string, content: string) => new File([content], name, { type: "text/plain" });

beforeEach(() => {
  invokeMock.mockReset();
  downloadJson.mockReset();
  reload.mockClear();
  refreshProfiles.mockClear();
  hidden = false;
  appData = { ...appData, accounts: [LIVRET], entries: [] };
});

describe("DataSettings — sauvegarde", () => {
  it("Exporter télécharge la sauvegarde renvoyée par le serveur", async () => {
    invokeMock.mockResolvedValue({ format: "scrat-export", profiles: [] });
    render(<DataSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Exporter" }));
    await waitFor(() => expect(downloadJson).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith("export_data");
    expect(downloadJson.mock.calls[0][0]).toMatch(/^scrat-sauvegarde-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it("Restaurer : résumé, confirmation obligatoire, puis import et rechargement", async () => {
    const bundle = { format: "scrat-export", schema_version: 1, exported_at: "2026-11-01T10:00:00Z", profiles: [{ id: "alice", name: "Alice" }, { id: "bob", name: "Bob" }] };
    invokeMock.mockResolvedValue({ profiles: 2, backup: "_backups/2026-11-11-avant-restauration" });
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier de sauvegarde/i), { target: { files: [file("s.json", JSON.stringify(bundle))] } });
    expect(await screen.findByText(/2026-11-01.*2 profils.*Alice, Bob/)).toBeInTheDocument();
    const go = screen.getByRole("button", { name: /Restaurer cette sauvegarde/i });
    expect(go).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/J'ai compris/i));
    fireEvent.click(go);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("import_data", { bundle }));
    await waitFor(() => expect(refreshProfiles).toHaveBeenCalled());
    expect(reload).toHaveBeenCalled();
    expect(await screen.findByText(/_backups\/2026-11-11-avant-restauration/)).toBeInTheDocument();
  });

  it("liste ce que la restauration a écarté, sans montant", async () => {
    const bundle = { format: "scrat-export", profiles: [{ id: "alice", name: "Alice" }] };
    invokeMock.mockResolvedValue({
      profiles: 1,
      backup: "_backups/x",
      dropped: [{ profile: "alice", kind: "saisie", id: "e9", date: "2026-03-15", amount: "solde 123.45 (versement 10.00)" }],
    });
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier de sauvegarde/i), { target: { files: [file("s.json", JSON.stringify(bundle))] } });
    fireEvent.click(await screen.findByLabelText(/J'ai compris/i));
    fireEvent.click(screen.getByRole("button", { name: /Restaurer cette sauvegarde/i }));
    expect(await screen.findByText(/1 élément écarté/)).toBeInTheDocument();
    expect(screen.getByText("alice · saisie · 2026-03-15")).toBeInTheDocument();
    expect(screen.queryByText(/123/)).not.toBeInTheDocument();
  });

  it("refuse un fichier qui n'est pas une sauvegarde Scrat, sans appeler le serveur", async () => {
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier de sauvegarde/i), { target: { files: [file("x.json", '{"hello":1}')] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/pas une sauvegarde Scrat/);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("affiche le refus du serveur (fichier plus récent)", async () => {
    invokeMock.mockRejectedValue(new Error("Données au format 9, écrites par une version plus récente de Scrat : mets Scrat à jour."));
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier de sauvegarde/i), {
      target: { files: [file("s.json", JSON.stringify({ format: "scrat-export", schema_version: 9, profiles: [{ name: "A" }] }))] },
    });
    fireEvent.click(await screen.findByLabelText(/J'ai compris/i));
    fireEvent.click(screen.getByRole("button", { name: /Restaurer cette sauvegarde/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/mets Scrat à jour/);
  });
});

describe("DataSettings — import CSV", () => {
  const csv = "date;compte;versement;solde\n31/01/2026;Livret A;100;1 100\n28/02/2026;livret a;100;1200\n28/02/2026;Inconnu;0;5\n31/03/2026;Livret A;0;1100\n";

  it("aperçu avec correspondance auto, doublons et lignes ignorées, puis import en un lot", async () => {
    appData = { ...appData, entries: [{ account_id: "a1", date: "2026-03-31", balance: 1100 } as unknown as Entry] };
    invokeMock.mockResolvedValue({ added: 2, skipped: 0 });
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier CSV/i), { target: { files: [file("ops.csv", csv)] } });

    expect(await screen.findByLabelText(/Compte pour « Livret A »/)).toHaveValue("a1");
    expect(screen.getByLabelText(/Compte pour « livret a »/)).toHaveValue("a1");
    expect(screen.getByLabelText(/Compte pour « Inconnu »/)).toHaveValue("");
    expect(screen.getByText(/2 à importer · 1 doublon .* · 1 ignorée/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Importer 2 opérations/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("import_entries", {
      entries: [
        { accountId: "a1", date: "2026-01-31", contribution: 100, balance: 1100 },
        { accountId: "a1", date: "2026-02-28", contribution: 100, balance: 1200 },
      ],
    }));
    expect(await screen.findByText(/2 opérations ajoutées/)).toBeInTheDocument();
    expect(reload).toHaveBeenCalled();
  });

  it("mode discret : l'aperçu ne montre aucun montant", async () => {
    hidden = true;
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier CSV/i), { target: { files: [file("ops.csv", csv)] } });
    await screen.findByLabelText(/Compte pour « Livret A »/);
    expect(screen.queryByText(/1\s?100/)).toBeNull();
  });

  it("en vue foyer, l'import vise un profil : « Choisir le profil » au lieu du fichier", () => {
    foyer = true;
    render(<DataSettings />);
    expect(screen.queryByLabelText(/Fichier CSV/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choisir le profil" }));
    expect(chooseProfile).toHaveBeenCalled();
    foyer = false;
  });

  it("liste les lignes en erreur", async () => {
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier CSV/i), { target: { files: [file("ops.csv", "date;compte;versement;solde\n99/99/2026;Livret A;0;1\n")] } });
    expect(await screen.findByText(/Ligne 2 : date illisible/)).toBeInTheDocument();
  });
});
