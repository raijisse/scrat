import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { deleteProject, parseProjectSentence, saveProject, saveReserve } from "../projectInput";

describe("saisie d'un projet en une phrase", () => {
  it("nom, montant à milliers, mois et année, commun", () => {
    expect(parseProjectSentence("Mariage 30 000 sept 2028 commun")).toEqual({
      label: "Mariage", amount: 30_000, month: 9, year: 2028, shared: true,
    });
  });

  it("« 15k », « 100 000 € », « en mars 2028 », « 09/2027 », « 2027-09 »", () => {
    expect(parseProjectSentence("Voiture 15k en 09/2027")).toEqual({ label: "Voiture", amount: 15_000, month: 9, year: 2027 });
    expect(parseProjectSentence("Apport maison 100 000 € en mars 2028 à deux")).toEqual({
      label: "Apport maison", amount: 100_000, month: 3, year: 2028, shared: true,
    });
    expect(parseProjectSentence("Travaux 2027-04 24 500,50")).toEqual({ label: "Travaux", amount: 24_500.5, month: 4, year: 2027 });
  });

  it("seul ce qui est reconnu est rendu : le reste est le nom", () => {
    expect(parseProjectSentence("Tour du monde")).toEqual({ label: "Tour du monde" });
    expect(parseProjectSentence("")).toEqual({});
    // Une année seule : l'année, sans le mois.
    expect(parseProjectSentence("Vélo 3000 en 2027")).toEqual({ label: "Vélo", amount: 3_000, year: 2027 });
  });
});

describe("écritures", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({});
  });
  const fields = { label: "Voiture", amount: 15_000, month: "2027-09", shared: false, keeps_value: false };

  it("crée, modifie (id du profil, sans préfixe), supprime, règle la réserve", async () => {
    await saveProject(fields, { profileId: "sam" });
    expect(invokeMock).toHaveBeenLastCalledWith("add_project", { profileId: "sam", project: fields });
    await saveProject(fields, { profileId: "sam", id: "sam:p1" });
    expect(invokeMock).toHaveBeenLastCalledWith("update_project", { profileId: "sam", projectId: "p1", project: fields });
    await deleteProject("sam:p1", { profileId: "sam" });
    expect(invokeMock).toHaveBeenLastCalledWith("delete_project", { profileId: "sam", projectId: "p1" });
    await saveReserve(5_000, { profileId: "camille" });
    expect(invokeMock).toHaveBeenLastCalledWith("set_project_reserve", { profileId: "camille", amount: 5_000 });
  });
});
