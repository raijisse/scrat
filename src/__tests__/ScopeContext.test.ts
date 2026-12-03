import { describe, it, expect, beforeEach } from "vitest";
import {
  defaultScope, foyerHouseholds, joinNames, partnerIds, resolveScope, scopeMemberIds, splitScopedId,
} from "../ScopeContext";
import { readStoredScope, writeStoredScope, SCOPE_KEY } from "../utils/scopeStore";
import type { Household, Profile } from "../types";

const P = (id: string): Profile => ({ id, name: id[0].toUpperCase() + id.slice(1), color: "" });
const H = (id: string, ...members: string[]): Household => ({
  id, label: id, parts: 2,
  declarants: members.map((m) => ({ profile_id: m, taxable_income: 0, ceiling_mode: "disabled" })),
} as Household);

const profiles = [P("camille"), P("sam"), P("bianca")];

describe("foyerHouseholds", () => {
  it("garde les foyers à deux déclarants existants", () => {
    expect(foyerHouseholds([H("f", "camille", "sam"), H("solo", "bianca")], profiles).map((h) => h.id)).toEqual(["f"]);
  });
  it("un déclarant dont le profil a disparu ne compte pas", () => {
    expect(foyerHouseholds([H("f", "camille", "zoe")], profiles)).toEqual([]);
  });
  it("liste des profils inconnue (hors ligne à froid) : on fait confiance aux déclarants", () => {
    expect(foyerHouseholds([H("f", "camille", "zoe")], [])).toHaveLength(1);
  });
});

describe("defaultScope / resolveScope", () => {
  const hh = [H("f", "camille", "sam")];
  it("défaut : foyer du profil courant", () => {
    expect(defaultScope(hh, profiles, "camille")).toEqual({ kind: "foyer", householdId: "f" });
  });
  it("défaut : profil courant s'il n'est pas dans le foyer", () => {
    expect(defaultScope(hh, profiles, "bianca")).toEqual({ kind: "profile", id: "bianca" });
  });
  it("profil demandé et existant : gardé", () => {
    expect(resolveScope({ kind: "profile", id: "sam" }, hh, profiles, "camille")).toEqual({ kind: "profile", id: "sam" });
  });
  it("profil demandé disparu : défaut", () => {
    expect(resolveScope({ kind: "profile", id: "zoe" }, hh, profiles, "camille")).toEqual({ kind: "foyer", householdId: "f" });
  });
  it("foyer demandé avant de connaître les foyers : gardé (provisoire)", () => {
    expect(resolveScope({ kind: "foyer", householdId: "f" }, null, profiles, "camille")).toEqual({ kind: "foyer", householdId: "f" });
  });
  it("rien de demandé avant de connaître les foyers : profil courant (provisoire)", () => {
    expect(resolveScope(null, null, profiles, "camille")).toEqual({ kind: "profile", id: "camille" });
  });
});

describe("scopeMemberIds", () => {
  it("foyer : déclarants connus, dans l'ordre du foyer", () => {
    expect(scopeMemberIds({ kind: "foyer", householdId: "f" }, [H("f", "sam", "camille")], profiles)).toEqual(["sam", "camille"]);
  });
  it("profil : lui seul", () => {
    expect(scopeMemberIds({ kind: "profile", id: "sam" }, [], profiles)).toEqual(["sam"]);
  });
});

describe("splitScopedId / joinNames", () => {
  it("découpe un id préfixé, ignore un id brut", () => {
    expect(splitScopedId("camille:pea")).toEqual({ profileId: "camille", localId: "pea" });
    expect(splitScopedId("pea")).toBeNull();
    expect(splitScopedId(":pea")).toBeNull();
  });
  it("joint les prénoms à la française", () => {
    expect(joinNames(["Camille"])).toBe("Camille");
    expect(joinNames(["Camille", "Sam"])).toBe("Camille & Sam");
    expect(joinNames(["Ana", "Bob", "Camille"])).toBe("Ana, Bob & Camille");
  });
});

describe("scopeStore — persistance", () => {
  beforeEach(() => localStorage.clear());
  it("aller-retour", () => {
    writeStoredScope({ kind: "foyer", householdId: "f" });
    expect(readStoredScope()).toEqual({ kind: "foyer", householdId: "f" });
    writeStoredScope(null);
    expect(readStoredScope()).toBeNull();
  });
  it("valeur corrompue ou mal formée : null, sans lever", () => {
    localStorage.setItem(SCOPE_KEY, "{pas du json");
    expect(readStoredScope()).toBeNull();
    localStorage.setItem(SCOPE_KEY, JSON.stringify({ kind: "profile", id: "" }));
    expect(readStoredScope()).toBeNull();
  });
});

describe("partnerIds", () => {
  it("l'autre déclarant du foyer du profil, s'il existe", () => {
    expect(partnerIds([H("f", "camille", "sam")], profiles, "camille")).toEqual(["sam"]);
    expect(partnerIds([H("f", "camille", "zoe")], profiles, "camille")).toEqual([]);
  });
  it("sans foyer : personne", () => {
    expect(partnerIds([], profiles, "camille")).toEqual([]);
    expect(partnerIds([H("solo", "bianca")], profiles, "bianca")).toEqual([]);
  });
});
