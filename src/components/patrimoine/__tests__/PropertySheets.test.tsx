import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { EditPropertySheet, NewPropertySheet } from "../PropertySheets";
import { ApiError } from "../../../api-error";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";
import { ScopeContext, type ScopeValue } from "../../../ScopeContext";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const declarant = (profile_id: string) => ({ profile_id, taxable_income: 0 });
const appData = {
  currentProfile: "regis",
  profiles: [{ id: "regis", name: "Régis", color: "#000" }, { id: "eva", name: "Eva", color: "#111" }],
  households: [{ id: "foyer", label: "Foyer", parts: 2, declarants: [declarant("regis"), declarant("eva")] }],
};
vi.mock("../../../AppDataContext", () => ({ useAppData: () => appData }));

const copy = (profile_id: string, share: number) => ({ profile_id, property_id: `p-${profile_id}`, share, statements: 8, loans: 1 });
type Copy = ReturnType<typeof copy>;
const T1 = "2026-11-01T10:00:00.123456Z";
/** Réponse de get_property_owners. */
const read = (owners: Copy[], modified_at = T1, label = "Maison") => ({ label, purchase_price: 300000, owners, members: ["regis", "eva"], modified_at });
const seenOf = (owners: Copy[], modified_at = T1) => ({ copies: owners.map((o) => ({ profile_id: o.profile_id, property_id: o.property_id })), modified_at });

let clock = 0;
/** Le temps qui passe entre deux gestes (la confirmation ignore un clic trop rapproché). */
const later = (ms: number) => {
  clock += ms;
};

beforeEach(() => {
  invokeMock.mockReset();
  clock = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});

describe("propriétaires d'un bien", () => {
  it("nouveau bien : le foyer listé, toi à 100 %, le total, les refus du serveur", async () => {
    invokeMock.mockResolvedValue({ id: "x" });
    const onCreated = vi.fn();
    render(<NewPropertySheet onClose={vi.fn()} onCreated={onCreated} />);
    const regis = screen.getByLabelText("Part de Régis (%)") as HTMLInputElement;
    const eva = screen.getByLabelText("Part de Eva (%)") as HTMLInputElement;
    expect([regis.value, eva.value]).toEqual(["100", ""]);
    fireEvent.change(screen.getByLabelText("Nom du bien"), { target: { value: "Maison" } });
    fireEvent.change(screen.getByLabelText("Prix d'achat"), { target: { value: "300 000" } });
    fireEvent.change(eva, { target: { value: "45" } });
    expect(screen.getByRole("alert").textContent).toBe("Total des parts : 145 %, au plus 100 %.");
    expect(screen.getByRole("button", { name: "Créer" })).toBeDisabled();
    fireEvent.change(regis, { target: { value: "55" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector(".prop-owner-total .num")?.textContent).toBe("100\u00a0%");
    fireEvent.click(screen.getByRole("button", { name: "Créer" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("add_property", {
        label: "Maison", purchasePrice: 300000, owners: [{ profile_id: "regis", share: 0.55 }, { profile_id: "eva", share: 0.45 }],
        purchaseDate: null, usage: "principale",
      }),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
  });

  it("date d'achat et usage : envoyés avec le bien, relus à la modification", async () => {
    invokeMock.mockResolvedValue({ id: "x" });
    const { unmount } = render(<NewPropertySheet onClose={vi.fn()} onCreated={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Nom du bien"), { target: { value: "Studio" } });
    fireEvent.change(screen.getByLabelText("Prix d'achat"), { target: { value: "150 000" } });
    fireEvent.change(screen.getByLabelText("Date d'achat"), { target: { value: "2012-06-01" } });
    fireEvent.change(screen.getByLabelText("Usage"), { target: { value: "locatif" } });
    fireEvent.click(screen.getByRole("button", { name: "Créer" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("add_property", expect.objectContaining({ purchaseDate: "2012-06-01", usage: "locatif" })),
    );
    unmount();

    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === "get_property_owners" ? { ...read([copy("regis", 1)]), purchase_date: "2012-06-01", usage: "secondaire" } : { id: "p-regis" },
    );
    render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />);
    await waitFor(() => expect((screen.getByLabelText("Date d'achat") as HTMLInputElement).value).toBe("2012-06-01"));
    expect((screen.getByLabelText("Usage") as HTMLSelectElement).value).toBe("secondaire");
  });

  it("modifier : parts préremplies ; retirer Eva demande une confirmation qui dit ce qui part", async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === "get_property_owners" ? read([copy("regis", 0.55), copy("eva", 0.45)]) : { id: "p-regis", share: 1 },
    );
    const onSaved = vi.fn();
    render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={onSaved} />);
    const eva = (await screen.findByLabelText("Part de Eva (%)")) as HTMLInputElement;
    expect([(screen.getByLabelText("Part de Régis (%)") as HTMLInputElement).value, eva.value]).toEqual(["55", "45"]);
    fireEvent.change(eva, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Part de Régis (%)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(screen.getByRole("alert").textContent).toBe("Supprime le bien, ses relevés et ses prêts chez Eva.");
    expect(invokeMock).not.toHaveBeenCalledWith("update_property", expect.anything());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retour" }));
    later(500);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("update_property", {
        profileId: "regis", propertyId: "p-regis", label: "Maison", purchasePrice: 300000, owners: [{ profile_id: "regis", share: 1 }],
        seen: seenOf([copy("regis", 0.55), copy("eva", 0.45)]), detach: false, purchaseDate: null, usage: null,
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ mine: { id: "p-regis", share: 1 }, kept: [copy("regis", 0.55)], touched: ["regis", "eva"] }));
  });

  it("modifier sans retirer personne : pas de confirmation ; le refus du serveur s'affiche tel quel", async () => {
    invokeMock
      .mockResolvedValueOnce(read([copy("regis", 1)]))
      .mockRejectedValueOnce(new ApiError(409, "Eva a déjà un bien « Studio »."))
      .mockResolvedValueOnce(read([copy("regis", 1)]));
    render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByLabelText("Part de Eva (%)");
    fireEvent.change(screen.getByLabelText("Nom du bien"), { target: { value: "Studio" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Eva a déjà un bien « Studio ».")).toBeTruthy();
  });

  describe("retirer un propriétaire ne part pas du geste qui ouvre la confirmation", () => {
    const removeEva = async () => {
      invokeMock.mockImplementation(async (cmd: string) =>
        cmd === "get_property_owners" ? read([copy("regis", 0.55), copy("eva", 0.45)]) : { id: "p-regis", share: 1 },
      );
      render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />);
      const eva = (await screen.findByLabelText("Part de Eva (%)")) as HTMLInputElement;
      fireEvent.change(eva, { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("Part de Régis (%)"), { target: { value: "100" } });
      return eva;
    };
    const settle = () => new Promise((r) => setTimeout(r, 30));

    it("double-clic sur « Enregistrer »", async () => {
      await removeEva();
      const btn = screen.getByRole("button", { name: "Enregistrer" });
      fireEvent.click(btn);
      later(120);
      fireEvent.click(btn);
      const del = screen.getByRole("button", { name: "Supprimer" });
      del.focus();
      fireEvent.click(del);
      await settle();
      expect(invokeMock).not.toHaveBeenCalledWith("update_property", expect.anything());
      expect(del).toHaveAttribute("type", "button");
      // Le clic ignoré ne laisse pas le focus sur « Supprimer » : une Entrée qui suit revient au formulaire.
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retour" }));
    });

    it("Entrée deux fois dans un champ, même longtemps après", async () => {
      const eva = await removeEva();
      fireEvent.submit(eva.form!);
      later(5_000);
      fireEvent.submit(eva.form!);
      await settle();
      expect(invokeMock).not.toHaveBeenCalledWith("update_property", expect.anything());
      expect(screen.getByRole("alert").textContent).toContain("chez Eva");
    });
  });

  it("fiche périmée : le 409 relit les propriétaires, le libellé et le prix ; rien n'est retiré sans les avoir montrés", async () => {
    const then = [copy("regis", 1)];
    const now = [copy("regis", 0.55), copy("eva", 0.45)];
    const T2 = "2026-11-02T09:00:00Z";
    invokeMock
      .mockResolvedValueOnce(read(then))
      .mockRejectedValueOnce(new ApiError(409, "Le bien a changé, rouvre la fiche."))
      .mockResolvedValueOnce(read(now, T2, "Maison de Nantes"))
      .mockResolvedValueOnce({ id: "p-regis", share: 0.55 });
    const onStale = vi.fn();
    render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} onStale={onStale} />);
    await screen.findByLabelText("Part de Eva (%)");
    fireEvent.change(screen.getByLabelText("Prix d'achat"), { target: { value: "305000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Le bien a changé entre-temps : vérifie puis enregistre.")).toBeTruthy();
    expect(invokeMock).toHaveBeenNthCalledWith(2, "update_property", expect.objectContaining({ owners: [{ profile_id: "regis", share: 1 }], seen: seenOf(then) }));
    expect(onStale).toHaveBeenCalled();
    expect((screen.getByLabelText("Nom du bien") as HTMLInputElement).value).toBe("Maison de Nantes");
    expect((screen.getByLabelText("Prix d'achat") as HTMLInputElement).value).toBe("300000");
    expect((screen.getByLabelText("Part de Eva (%)") as HTMLInputElement).value).toBe("45");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenLastCalledWith("update_property", {
        profileId: "regis", propertyId: "p-regis", label: "Maison de Nantes", purchasePrice: 300000,
        owners: [{ profile_id: "regis", share: 0.55 }, { profile_id: "eva", share: 0.45 }], seen: seenOf(now, T2), detach: false,
        purchaseDate: null, usage: null,
      }),
    );
  });

  it("mode confidentialité : les parts restent lisibles (une part n'est pas un montant), le prix est masqué", async () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      invokeMock.mockResolvedValueOnce(read([copy("regis", 0.55), copy("eva", 0.45)]));
      render(
        <PrivacyProvider>
          <EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />
        </PrivacyProvider>,
      );
      const eva = await screen.findByLabelText("Part de Eva (%)");
      expect(eva).not.toHaveClass("amount-input--masked");
      expect(screen.getByLabelText("Part de Régis (%)")).not.toHaveClass("amount-input--masked");
      expect(screen.getByLabelText("Prix d'achat")).toHaveClass("amount-input--masked");
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });

  it("se retirer soi-même : « chez toi », bouton « Supprimer »", async () => {
    invokeMock.mockResolvedValueOnce(read([copy("regis", 0.55), copy("eva", 0.45)]));
    const scope: ScopeValue = {
      scope: { kind: "profile", id: "regis" }, isFoyer: false, household: null, members: [], foyers: [], setScope: vi.fn(), summaries: {},
      loadSummaries: vi.fn(), forgetSummaries: vi.fn(), chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
    };
    render(
      <ScopeContext.Provider value={scope}>
        <EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />
      </ScopeContext.Provider>,
    );
    fireEvent.change(await screen.findByLabelText("Part de Régis (%)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Part de Eva (%)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(screen.getByRole("alert").textContent).toBe("Supprime le bien, ses relevés et ses prêts chez toi.");
    expect(screen.getByRole("button", { name: "Supprimer" })).toBeTruthy();
  });

  it("lignes dans l'ordre des profils, même lues depuis la copie d'Eva", async () => {
    invokeMock.mockResolvedValueOnce({ ...read([copy("eva", 0.45), copy("regis", 0.55)]), members: ["eva", "regis"] });
    render(<EditPropertySheet profileId="eva" propertyId="p-eva" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByLabelText("Part de Eva (%)");
    expect(screen.getAllByLabelText(/^Part de/).map((x) => x.getAttribute("aria-label"))).toEqual(["Part de Régis (%)", "Part de Eva (%)"]);
  });

  it("deux homonymes à 100 % chacun : « Séparer les biens » renomme la seule copie du profil", async () => {
    const both = [copy("regis", 1), copy("eva", 1)];
    invokeMock.mockResolvedValueOnce(read(both, T1, "Parking")).mockResolvedValueOnce({ id: "p-regis", share: 1 });
    const onSaved = vi.fn();
    render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Parking" purchasePrice={300000} onClose={vi.fn()} onSaved={onSaved} />);
    await screen.findByLabelText("Part de Eva (%)");
    expect(screen.getByRole("alert").textContent).toMatch(/^Total des parts : 200\s%, au plus 100\s%\.$/);
    fireEvent.click(screen.getByRole("button", { name: "Séparer les biens" }));
    expect(screen.queryByLabelText("Part de Eva (%)")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("Change le nom pour séparer les biens.");
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nom du bien"), { target: { value: "Parking Nantes" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenLastCalledWith("update_property", {
        profileId: "regis", propertyId: "p-regis", label: "Parking Nantes", purchasePrice: 300000,
        owners: [{ profile_id: "regis", share: 1 }], seen: seenOf(both), detach: true, purchaseDate: null, usage: null,
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ mine: { id: "p-regis", share: 1 }, kept: both, touched: ["regis", "eva"] }));
  });

  it("un bien commun à 100 % : pas de « Séparer les biens »", async () => {
    invokeMock.mockResolvedValueOnce(read([copy("regis", 0.55), copy("eva", 0.45)]));
    render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByLabelText("Part de Eva (%)");
    expect(screen.queryByRole("button", { name: "Séparer les biens" })).toBeNull();
  });
});

