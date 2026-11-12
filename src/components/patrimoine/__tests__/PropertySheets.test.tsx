import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { EditPropertySheet, NewPropertySheet } from "../PropertySheets";
import { ApiError } from "../../../api-error";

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
      }),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
  });

  it("modifier : parts préremplies ; retirer Eva demande une confirmation qui dit ce qui part", async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === "get_property_owners" ? { owners: [copy("regis", 0.55), copy("eva", 0.45)], members: ["regis", "eva"] } : { id: "p-regis", share: 1 },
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
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ mine: { id: "p-regis", share: 1 }, kept: [copy("regis", 0.55)] }));
  });

  it("modifier sans retirer personne : pas de confirmation ; le refus du serveur s'affiche tel quel", async () => {
    invokeMock
      .mockResolvedValueOnce({ owners: [copy("regis", 1)], members: ["regis", "eva"] })
      .mockRejectedValueOnce(new ApiError(409, "Eva a déjà un bien « Studio »."));
    render(<EditPropertySheet profileId="regis" propertyId="p-regis" label="Maison" purchasePrice={300000} onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByLabelText("Part de Eva (%)");
    fireEvent.change(screen.getByLabelText("Nom du bien"), { target: { value: "Studio" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Eva a déjà un bien « Studio ».")).toBeTruthy();
  });

  describe("retirer un propriétaire ne part pas du geste qui ouvre la confirmation", () => {
    const removeEva = async () => {
      invokeMock.mockImplementation(async (cmd: string) =>
        cmd === "get_property_owners" ? { owners: [copy("regis", 0.55), copy("eva", 0.45)], members: ["regis", "eva"] } : { id: "p-regis", share: 1 },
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
      fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
      await settle();
      expect(invokeMock).not.toHaveBeenCalledWith("update_property", expect.anything());
      expect(screen.getByRole("button", { name: "Supprimer" })).toHaveAttribute("type", "button");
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
});

