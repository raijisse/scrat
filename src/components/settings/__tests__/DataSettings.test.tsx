import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Account, Entry } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const downloadJson = vi.fn();
const downloadText = vi.fn();
vi.mock("../../../utils/fileIO", async (orig) => ({
  ...(await orig<typeof import("../../../utils/fileIO")>()),
  downloadJson: (...a: unknown[]) => downloadJson(...a),
  downloadText: (...a: unknown[]) => downloadText(...a),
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
  downloadText.mockReset();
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

  it("« Modèle » télécharge un CSV au format de l'import : la dernière ligne de chaque compte", () => {
    appData = { ...appData, entries: [
      { account_id: "a1", date: "2026-10-31", contribution: 100, balance: 12000 },
      { account_id: "a1", date: "2026-11-30", contribution: 200, balance: 12450.5 },
    ] as unknown as Entry[] };
    render(<DataSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Modèle" }));
    expect(downloadText).toHaveBeenCalledTimes(1);
    const [name, text, type] = downloadText.mock.calls[0];
    expect(name).toBe("scrat-modele.csv");
    expect(type).toBe("text/csv");
    expect(text).toMatch(/date;compte;versement;solde\r\n30\/11\/2026;Livret A;200;12450,50\r\n$/);
  });

  it("profil sans compte : chaque compte du fichier est créé (type deviné), puis ses opérations importées", async () => {
    appData = { ...appData, accounts: [], entries: [] };
    invokeMock.mockImplementation(async (cmd: string, args?: { label?: string }) => {
      if (cmd === "add_account") return { id: args?.label === "PEA" ? "pea-1" : "livret-1", label: args?.label };
      if (cmd === "import_entries") return { added: 3, skipped: 0 };
      return null;
    });
    render(<DataSettings />);
    const ops = "date;compte;versement;solde\n31/01/2026;Livret A;100;1100\n28/02/2026;Livret A;100;1200\n28/02/2026;PEA;500;2500\n";
    fireEvent.change(screen.getByLabelText(/Fichier CSV/i), { target: { files: [file("ops.csv", ops)] } });

    expect(await screen.findByLabelText(/Compte pour « Livret A »/)).toHaveValue("new:Livret A");
    expect(screen.getByLabelText(/Type du compte « Livret A »/)).toHaveValue("livret_a");
    expect(screen.getByLabelText(/Type du compte « PEA »/)).toHaveValue("pea");
    expect(screen.queryByText(/crée-les d'abord/)).toBeNull();
    expect(within(screen.getByRole("table")).getAllByText("PEA")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: /Importer 3 opérations/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("import_entries", {
      entries: [
        { accountId: "livret-1", date: "2026-01-31", contribution: 100, balance: 1100 },
        { accountId: "livret-1", date: "2026-02-28", contribution: 100, balance: 1200 },
        { accountId: "pea-1", date: "2026-02-28", contribution: 500, balance: 2500 },
      ],
    }));
    // Livret : la valeur avant sa 1re ligne ; PEA : rien d'ouvert, versé inconnu (comme l'ajout rapide).
    expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "Livret A", envelopeType: "livret_a", initialBalance: 1000 }));
    expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "PEA", envelopeType: "pea", initialBalance: 0, totalDeposits: null }));
    const order = invokeMock.mock.calls.map((c) => c[0]);
    expect(order.lastIndexOf("add_account")).toBeLessThan(order.indexOf("import_entries"));
    expect(reload).toHaveBeenCalled();
  });

  it("profil avec comptes : un nom inconnu reste ignoré ; « Nouveau compte » le crée, avec le type choisi", async () => {
    invokeMock.mockImplementation(async (cmd: string, args?: { label?: string }) => {
      if (cmd === "add_account") return { id: "new-1", label: args?.label };
      if (cmd === "import_entries") return { added: 4, skipped: 0 };
      return null;
    });
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier CSV/i), { target: { files: [file("ops.csv", csv)] } });
    const select = await screen.findByLabelText(/Compte pour « Inconnu »/);
    expect(select).toHaveValue("");
    expect(screen.queryByLabelText(/Type du compte « Inconnu »/)).toBeNull();

    fireEvent.change(select, { target: { value: "new:Inconnu" } });
    const type = screen.getByLabelText(/Type du compte « Inconnu »/);
    expect(type).toHaveValue("other");
    fireEvent.change(type, { target: { value: "crypto" } });
    fireEvent.click(screen.getByRole("button", { name: /Importer 4 opérations/i }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_account_asset_class", { accountId: "new-1", assetClass: "crypto" }));
    expect(invokeMock).toHaveBeenCalledWith("add_account", expect.objectContaining({ label: "Inconnu", envelopeType: "other" }));
    expect(invokeMock.mock.calls.filter((c) => c[0] === "add_account")).toHaveLength(1);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("import_entries", expect.objectContaining({
      entries: expect.arrayContaining([{ accountId: "new-1", date: "2026-02-28", contribution: 0, balance: 5 }]),
    })));
  });

  it("compte à lignes : le modèle écrit sa valeur titres compris, l'import n'en garde que les espèces", async () => {
    const pea = { id: "pea", label: "PEA", initial_balance: 0 } as unknown as Account;
    const peaEntries = [{ account_id: "pea", date: "2026-11-02", contribution: 0, balance: 130 }] as unknown as Entry[];
    // Valeur du jour (espèces + titres) : titres à 23 470 € le 2 novembre, 23 600 € le 30.
    const history = [{ date: "2026-11-02", total: 23600 }, { date: "2026-11-30", total: 23730 }];
    appData = { ...appData, accounts: [pea], entries: peaEntries, accountHistory: { pea: history }, allPositions: [{ account_id: "pea" }] } as typeof appData;
    invokeMock.mockResolvedValue({ added: 1, skipped: 0 });
    render(<DataSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Modèle" }));
    expect(downloadText.mock.calls[0][1]).toContain("02/11/2026;PEA;0;23600\r\n");

    const ops = "date;compte;versement;solde\n02/11/2026;PEA;0;23600\n30/11/2026;PEA;300;24030\n";
    fireEvent.change(screen.getByLabelText(/Fichier CSV/i), { target: { files: [file("ops.csv", ops)] } });
    expect(await screen.findByText(/1 à importer · 1 doublon/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Importer 1 opération/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("import_entries", {
      entries: [{ accountId: "pea", date: "2026-11-30", contribution: 300, balance: 430 }],
    }));
  });

  it("liste les lignes en erreur", async () => {
    render(<DataSettings />);
    fireEvent.change(screen.getByLabelText(/Fichier CSV/i), { target: { files: [file("ops.csv", "date;compte;versement;solde\n99/99/2026;Livret A;0;1\n")] } });
    expect(await screen.findByText(/Ligne 2 : date illisible/)).toBeInTheDocument();
  });
});
