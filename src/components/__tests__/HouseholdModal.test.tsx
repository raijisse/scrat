import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { HouseholdModal, derivedParts } from "../HouseholdModal";
import { setInvokeImpl } from "../../invoke-adapter";
import type { Household, Profile } from "../../types";

const profiles = [
  { id: "regis", name: "Régis", color: "#0f0" },
  { id: "eva", name: "Eva", color: "#0ff" },
] as unknown as Profile[];

const renderModal = (o: { household?: Household | null; onClose?: () => void; onSaved?: () => void } = {}) =>
  render(<HouseholdModal profiles={profiles} household={o.household ?? null} onClose={o.onClose ?? (() => {})} onSaved={o.onSaved ?? (() => {})} />);

beforeEach(() => setInvokeImpl(() => Promise.resolve(true)));

describe("derivedParts", () => {
  it("1 par adulte, ½ pour les deux premiers enfants, 1 ensuite", () => {
    expect(derivedParts(1, 0)).toBe(1);
    expect(derivedParts(2, 1)).toBe(2.5);
    expect(derivedParts(2, 3)).toBe(4);
    expect(derivedParts(0, 0)).toBe(1);
  });
});

describe("HouseholdModal", () => {
  it("s'ouvre dans une feuille titrée « Foyer fiscal »", () => {
    renderModal();
    expect(screen.getByRole("dialog", { name: "Foyer fiscal" })).toBeInTheDocument();
  });

  it("cocher un déclarant fait apparaître son revenu imposable", () => {
    renderModal();
    expect(screen.queryByLabelText(/revenu imposable de Régis/i)).toBeNull();
    fireEvent.click(screen.getByLabelText("Régis"));
    expect(screen.getByLabelText(/revenu imposable de Régis/i)).toBeInTheDocument();
  });

  it("déduit les parts du couple et des enfants ; les parts ne descendent pas sous 0,5", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText("Régis"));
    fireEvent.click(screen.getByLabelText("Eva"));
    const parts = screen.getByLabelText("Parts (quotient familial)") as HTMLInputElement;
    expect(parts.value).toBe("2");
    fireEvent.change(screen.getByLabelText(/Enfants à charge/i), { target: { value: "1" } });
    expect(parts.value).toBe("2.5");
    expect(parts).toHaveAttribute("min", "0.5");
  });

  it("relit les enfants enregistrés ; les parts en découlent", () => {
    const household: Household = {
      id: "f", label: "Foyer", parts: 3, children: 2,
      declarants: [{ profile_id: "regis", taxable_income: 40000 }, { profile_id: "eva", taxable_income: 30000 }],
    };
    renderModal({ household });
    const children = screen.getByLabelText(/Enfants à charge/i) as HTMLInputElement;
    const parts = screen.getByLabelText("Parts (quotient familial)") as HTMLInputElement;
    expect(children.value).toBe("2");
    expect(parts.value).toBe("3");
    fireEvent.change(children, { target: { value: "3" } });
    expect(parts.value).toBe("4");
  });

  it("foyer d'avant sans enfants enregistrés : les enfants se déduisent des parts", () => {
    const household: Household = {
      id: "f", label: "Foyer", parts: 2.5,
      declarants: [{ profile_id: "regis", taxable_income: 40000 }, { profile_id: "eva", taxable_income: 30000 }],
    };
    renderModal({ household });
    const children = screen.getByLabelText(/Enfants à charge/i) as HTMLInputElement;
    const parts = screen.getByLabelText("Parts (quotient familial)") as HTMLInputElement;
    expect(children.value).toBe("1");
    expect(parts.value).toBe("2.5");
    fireEvent.change(children, { target: { value: "2" } });
    expect(parts.value).toBe("3");
  });

  it("une part corrigée à la main reste en plus quand les enfants changent", async () => {
    const calls: unknown[] = [];
    setInvokeImpl((cmd: string, args?: unknown) => { calls.push([cmd, args]); return Promise.resolve(true); });
    // Parent isolé : 1 + ½ (enfant) + ½ (case T).
    const household: Household = { id: "f", label: "Foyer", parts: 2, children: 1, declarants: [{ profile_id: "regis", taxable_income: 40000 }] };
    renderModal({ household, onSaved: () => {} });
    const parts = screen.getByLabelText("Parts (quotient familial)") as HTMLInputElement;
    expect(parts.value).toBe("2");
    fireEvent.change(screen.getByLabelText(/Enfants à charge/i), { target: { value: "2" } });
    expect(parts.value).toBe("2.5");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(calls.length).toBe(1));
    const [, args] = calls[0] as [string, { household: Household }];
    expect(args.household).toMatchObject({ parts: 2.5, children: 2 });
  });

  it("enregistre le foyer (revenu saisi à la française) puis ferme", async () => {
    const calls: unknown[] = [];
    setInvokeImpl((cmd: string, args?: unknown) => { calls.push([cmd, args]); return Promise.resolve(true); });
    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderModal({ onClose, onSaved });
    fireEvent.click(screen.getByLabelText("Régis"));
    fireEvent.change(screen.getByLabelText(/revenu imposable de Régis/i), { target: { value: "46 000,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
    const [cmd, args] = calls[0] as [string, { household: Household }];
    expect(cmd).toBe("set_household");
    expect(args.household.parts).toBe(1);
    expect(args.household.declarants).toEqual([
      { profile_id: "regis", taxable_income: 46000.5, ceiling_mode: "estimated", ceiling_amount: null, ceiling_year: null },
    ]);
    expect(args.household.mutualize_ceilings).toBe(false);
  });

  it("moins-values en report : le champ des titulaires d'un CTO ou d'un report saisi, gardé avec son année", async () => {
    const calls: unknown[] = [];
    setInvokeImpl((cmd: string, args?: unknown) => { calls.push([cmd, args]); return Promise.resolve(true); });
    const onSaved = vi.fn();
    const household: Household = {
      id: "f", label: "Foyer", parts: 2, children: 0,
      declarants: [
        { profile_id: "regis", taxable_income: 40000, loss_carry: 1200, loss_carry_year: 2025 },
        { profile_id: "eva", taxable_income: 30000 },
      ],
    };
    const { unmount } = render(<HouseholdModal profiles={profiles} household={household} onClose={() => {}} onSaved={onSaved} />);
    expect(screen.getByLabelText("Moins-values en report de Régis au 1er janv. 2025")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Moins-values en report de Eva/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const [, args] = calls[0] as [string, { household: Household }];
    expect(args.household.declarants[0]).toMatchObject({ loss_carry: 1200, loss_carry_year: 2025 });
    expect(args.household.declarants[1]).not.toHaveProperty("loss_carry");
    unmount();

    // Titulaire d'un CTO : le champ s'ouvre ; un montant saisi vaut au 1er janvier de cette année.
    render(<HouseholdModal profiles={profiles} household={household} ctoHolders={["eva"]} onClose={() => {}} onSaved={onSaved} />);
    const year = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(`Moins-values en report de Eva au 1er janv. ${year}`), { target: { value: "350" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(calls.length).toBe(2));
    const [, again] = calls[1] as [string, { household: Household }];
    expect(again.household.declarants[1]).toMatchObject({ loss_carry: 350, loss_carry_year: year });
  });

  it("reste ouverte et affiche le refus du serveur", async () => {
    setInvokeImpl(() => Promise.reject("revenu imposable négatif"));
    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderModal({ onClose, onSaved });
    fireEvent.click(screen.getByLabelText("Régis"));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/revenu imposable négatif/));
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("refuse un foyer sans déclarant", async () => {
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/au moins un déclarant/);
  });

  it("plafond PER : le montant de l'avis n'est demandé qu'en mode « Avis d'impôt »", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText("Régis"));
    const modes = screen.getByRole("tablist", { name: /Suivi du plafond PER de Régis/i });
    expect(screen.queryByLabelText(/Plafond disponible de Régis/i)).toBeNull();
    fireEvent.click(within(modes).getByRole("tab", { name: "Avis d'impôt" }));
    expect(screen.getByLabelText(/Plafond disponible de Régis/i)).toBeInTheDocument();
  });

  it("la définition du plafond suit la LF 2026 : reports inclus, sans « 3 dernières années »", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText("Régis"));
    const info = screen.getByRole("button", { name: "Plafond PER : définition" }).getAttribute("title") ?? "";
    expect(info).toMatch(/reports inclus/);
    expect(info).toMatch(/après 70 ans/);
    expect(info).not.toMatch(/3 dernières années/);
  });

  it("la mutualisation ne se propose qu'à deux déclarants", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText("Régis"));
    expect(screen.queryByLabelText(/Mutualiser les plafonds/i)).toBeNull();
    fireEvent.click(screen.getByLabelText("Eva"));
    expect(screen.getByLabelText(/Mutualiser les plafonds/i)).toBeChecked();
  });

  it("statut du couple : mariés ou pacsés par défaut, proposé à deux déclarants seulement", () => {
    renderModal();
    fireEvent.click(screen.getByLabelText("Régis"));
    expect(screen.queryByRole("tablist", { name: "Couple" })).toBeNull();
    fireEvent.click(screen.getByLabelText("Eva"));
    const status = screen.getByRole("tablist", { name: "Couple" });
    expect(within(status).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Mariés ou pacsés", "En couple"]);
    expect(within(status).getByRole("tab", { name: "Mariés ou pacsés" })).toHaveAttribute("aria-selected", "true");
  });

  it("en couple : chacun ses enfants et ses parts, pas de mutualisation (6QR)", async () => {
    const calls: unknown[] = [];
    setInvokeImpl((cmd: string, args?: unknown) => { calls.push([cmd, args]); return Promise.resolve(true); });
    const household: Household = {
      id: "f", label: "Foyer", parts: 2.5, children: 1, mutualize_ceilings: true,
      declarants: [{ profile_id: "regis", taxable_income: 60000 }, { profile_id: "eva", taxable_income: 20000 }],
    };
    renderModal({ household, onSaved: () => {} });
    fireEvent.click(screen.getByRole("tab", { name: "En couple" }));
    // L'enfant du foyer passe au premier déclarant ; parts, mutualisation du foyer : plus là.
    expect((screen.getByLabelText("Enfants à charge de Régis") as HTMLInputElement).value).toBe("1");
    expect((screen.getByLabelText("Parts de Régis") as HTMLInputElement).value).toBe("1,5");
    expect((screen.getByLabelText("Parts de Eva") as HTMLInputElement).value).toBe("1");
    expect(screen.queryByLabelText("Parts (quotient familial)")).toBeNull();
    expect(screen.queryByLabelText(/Mutualiser les plafonds/i)).toBeNull();
    fireEvent.change(screen.getByLabelText("Enfants à charge de Eva"), { target: { value: "2" } });
    expect((screen.getByLabelText("Parts de Eva") as HTMLInputElement).value).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(calls.length).toBe(1));
    const [, args] = calls[0] as [string, { household: Household }];
    expect(args.household).toMatchObject({ status: "cohabiting", mutualize_ceilings: false, children: null, parts: 3.5 });
    expect(args.household.declarants.map((d) => [d.profile_id, d.children])).toEqual([["regis", 1], ["eva", 2]]);
  });

  it("relit un couple en couple ; revenir à « mariés ou pacsés » rend les enfants au foyer", () => {
    const household: Household = {
      id: "f", label: "Foyer", parts: 3.5, status: "cohabiting",
      declarants: [{ profile_id: "regis", taxable_income: 60000, children: 1 }, { profile_id: "eva", taxable_income: 20000, children: 2 }],
    };
    renderModal({ household });
    expect(screen.getByRole("tab", { name: "En couple" })).toHaveAttribute("aria-selected", "true");
    expect((screen.getByLabelText("Enfants à charge de Eva") as HTMLInputElement).value).toBe("2");
    fireEvent.click(screen.getByRole("tab", { name: "Mariés ou pacsés" }));
    expect((screen.getByLabelText(/Enfants à charge/i) as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText("Parts (quotient familial)") as HTMLInputElement).value).toBe("4");
  });

  it("un foyer existant peut être supprimé, après confirmation", async () => {
    const calls: unknown[] = [];
    setInvokeImpl((cmd: string, args?: unknown) => { calls.push([cmd, args]); return Promise.resolve(true); });
    const onSaved = vi.fn();
    const household: Household = { id: "f1", label: "Foyer", parts: 1, declarants: [{ profile_id: "regis", taxable_income: 40000 }] };
    renderModal({ household, onSaved });
    fireEvent.click(screen.getByRole("button", { name: "Supprimer ce foyer" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmer la suppression" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls[0]).toEqual(["delete_household", { householdId: "f1" }]);
  });
});
