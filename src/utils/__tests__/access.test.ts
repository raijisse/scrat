import { describe, it, expect, beforeEach } from "vitest";
import { getAccess, loadAccess, OWNER_ACCESS, parseWhoami, setAccess } from "../access";
import { setInvokeImpl } from "../../invoke-adapter";

describe("parseWhoami", () => {
  it("propriétaire par défaut : réponse absente, illisible ou owner", () => {
    expect(parseWhoami(null)).toEqual(OWNER_ACCESS);
    expect(parseWhoami("x")).toEqual(OWNER_ACCESS);
    expect(parseWhoami({ owner: true, profile_ids: null, household_id: null })).toEqual(OWNER_ACCESS);
  });

  it("lien limité à un profil, ou à un foyer", () => {
    expect(parseWhoami({ owner: false, profile_ids: ["eva"], household_id: null })).toEqual({
      owner: false, profileIds: ["eva"], householdId: null,
    });
    expect(parseWhoami({ owner: false, profile_ids: ["eva", "regis"], household_id: "f" })).toEqual({
      owner: false, profileIds: ["eva", "regis"], householdId: "f",
    });
  });

  it("lien d'avant le périmètre : lecture seule, tous les profils", () => {
    expect(parseWhoami({ owner: false, profile_ids: null, household_id: null })).toEqual({
      owner: false, profileIds: null, householdId: null,
    });
  });
});

describe("loadAccess", () => {
  beforeEach(() => setAccess(OWNER_ACCESS));

  it("applique la réponse du serveur", async () => {
    setInvokeImpl(async (cmd) => (cmd === "whoami" ? { owner: false, profile_ids: ["eva"], household_id: null } : null));
    await loadAccess();
    expect(getAccess().owner).toBe(false);
  });

  it("un échec réseau garde l'accès connu", async () => {
    setAccess({ owner: false, profileIds: ["eva"], householdId: null });
    setInvokeImpl(async () => { throw new TypeError("Failed to fetch"); });
    await loadAccess();
    expect(getAccess().profileIds).toEqual(["eva"]);
  });
});
