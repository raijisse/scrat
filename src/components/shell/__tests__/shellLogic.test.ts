import { describe, it, expect } from "vitest";
import { countPointItems } from "../pointItems";
import { decideAccountRoute } from "../routeGuards";
import { accountPath, fiscalitePath, patrimoinePath, propertyPath, readAccountTab, readPatrimoineFilters, reglagesPath } from "../routes";
import { shouldReloadOnForeground, FOREGROUND_STALE_MS } from "../../../utils/foregroundReload";
import type { Account, Entry, Property, PropertyUpdate } from "../../../types";

const acc = (id: string): Account => ({ id, label: id, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "livret_a" });
const entry = (account_id: string, date: string): Entry => ({ id: `${account_id}${date}`, account_id, date, contribution: 0, balance: 0 });
const prop = (id: string, label: string): Property => ({ id, label, purchase_price: 0, share: 0.5 });
const upd = (property_id: string, date: string): PropertyUpdate => ({ id: property_id + date, property_id, date, estimated_value: 0, crd: 0 });

describe("countPointItems", () => {
  const now = new Date(2026, 10, 11); // 11 novembre 2026
  it("compte les comptes pas mis à jour ce mois-ci, et les jamais saisis", () => {
    const r = countPointItems({
      accounts: [acc("a"), acc("b"), acc("c")],
      entries: [entry("a", "2026-10-03"), entry("b", "2026-11-02")],
      properties: [], propertyUpdates: [],
    }, now);
    expect(r).toEqual({ accounts: 2, properties: 0, total: 2 }); // a (octobre) + c (jamais)
  });
  it("un bien commun du foyer (même libellé chez deux profils) compte une fois", () => {
    const r = countPointItems({
      accounts: [],
      entries: [],
      properties: [prop("camille:x", "Appartement Lyon"), prop("sam:x", "appartement lyon ")],
      propertyUpdates: [upd("camille:x", "2026-10-01"), upd("sam:x", "2026-10-01")],
    }, now);
    expect(r.properties).toBe(1);
  });
  it("un bien réestimé ce mois-ci n'est pas à refaire", () => {
    const r = countPointItems({
      accounts: [], entries: [], properties: [prop("x", "Maison")], propertyUpdates: [upd("x", "2026-11-01")],
    }, now);
    expect(r.properties).toBe(0);
  });
});

describe("routes", () => {
  it("lit les filtres et retombe sur les défauts", () => {
    expect(readPatrimoineFilters(new URLSearchParams("groupe=crypto&par=classe&qui=sam")))
      .toEqual({ groupe: "crypto", par: "classe", qui: "sam" });
    expect(readPatrimoineFilters(new URLSearchParams("groupe=inconnu&par=x")))
      .toEqual({ groupe: null, par: "enveloppe", qui: "tous" });
  });
  it("n'écrit que les filtres hors défaut", () => {
    expect(patrimoinePath()).toBe("/patrimoine");
    expect(patrimoinePath({ groupe: "immo", par: "enveloppe", qui: "tous" })).toBe("/patrimoine?groupe=immo");
    expect(patrimoinePath({ par: "classe", qui: "sam" })).toBe("/patrimoine?par=classe&qui=sam");
  });
  it("garde le « : » des ids préfixés lisible", () => {
    expect(accountPath("camille:pea")).toBe("/patrimoine/camille:pea");
    expect(propertyPath("a b")).toBe("/patrimoine/biens/a%20b");
  });
  it("fiche compte : onglet, position et action dans l'adresse ; Aperçu par défaut", () => {
    expect(accountPath("pea", { onglet: "positions" })).toBe("/patrimoine/pea?onglet=positions");
    expect(accountPath("pea", { onglet: "apercu" })).toBe("/patrimoine/pea");
    expect(accountPath("camille:pea", { position: "camille:p1" })).toBe("/patrimoine/camille:pea?position=camille:p1");
    expect(accountPath("sam:livret-a", { action: "operation" })).toBe("/patrimoine/sam:livret-a?action=operation");
    expect(readAccountTab(new URLSearchParams("onglet=operations"))).toBe("operations");
    expect(readAccountTab(new URLSearchParams("onglet=n'importe"))).toBe("apercu");
  });
  it("cartes visées par un lien (#ancre)", () => {
    expect(fiscalitePath("sortie")).toBe("/fiscalite#sortie");
    expect(fiscalitePath()).toBe("/fiscalite");
    expect(reglagesPath("donnees")).toBe("/reglages#donnees");
  });
});

describe("decideAccountRoute", () => {
  const base = { everLoaded: true, currentProfile: "camille", memberIds: ["camille", "sam"], foyerReady: false };
  const foyer = { kind: "foyer" as const, householdId: "f" };
  const camille = { kind: "profile" as const, id: "camille" };

  it("lien profond : rien avant le 1er chargement (ux-m00)", () => {
    expect(decideAccountRoute("pea", { ...base, everLoaded: false, accountIds: [], scope: camille })).toEqual({ kind: "wait" });
  });
  it("profil : compte présent → affiché", () => {
    expect(decideAccountRoute("pea", { ...base, accountIds: ["pea"], scope: camille })).toEqual({ kind: "show" });
  });
  it("profil : id préfixé du même profil → id brut", () => {
    expect(decideAccountRoute("camille:pea", { ...base, accountIds: ["pea"], scope: camille }))
      .toEqual({ kind: "redirect", to: "/patrimoine/pea" });
  });
  it("profil : id préfixé d'un autre profil → proposer ce profil", () => {
    expect(decideAccountRoute("sam:cto", { ...base, accountIds: ["pea"], scope: camille }))
      .toEqual({ kind: "choose-profile", profileId: "sam" });
  });
  it("foyer : id brut → préfixé par le profil courant d'abord", () => {
    expect(decideAccountRoute("livret-a", { ...base, accountIds: ["sam:livret-a", "camille:livret-a"], scope: foyer }))
      .toEqual({ kind: "redirect", to: "/patrimoine/camille:livret-a" });
  });
  it("foyer : id brut d'un seul membre → préfixé par ce membre", () => {
    expect(decideAccountRoute("cto", { ...base, accountIds: ["sam:cto"], scope: foyer }))
      .toEqual({ kind: "redirect", to: "/patrimoine/sam:cto" });
  });
  it("foyer : fiche historique (pas prête pour le foyer) → ouvrir le profil propriétaire", () => {
    expect(decideAccountRoute("sam:cto", { ...base, accountIds: ["sam:cto"], scope: foyer }))
      .toEqual({ kind: "choose-profile", profileId: "sam" });
  });
  it("foyer : fiche prête pour le foyer → affichée", () => {
    expect(decideAccountRoute("sam:cto", { ...base, foyerReady: true, accountIds: ["sam:cto"], scope: foyer }))
      .toEqual({ kind: "show" });
  });
  it("compte inconnu → la page décide (affichée)", () => {
    expect(decideAccountRoute("zzz", { ...base, accountIds: ["pea"], scope: camille })).toEqual({ kind: "show" });
  });
});

describe("shouldReloadOnForeground (ux-m17)", () => {
  const now = 1_000_000_000;
  it("app Mac : jamais", () => {
    expect(shouldReloadOnForeground({ isTauri: true, isIOS: false, lastLoadedAt: 0, now })).toBe(false);
  });
  it("app iOS : toujours (sortie de l'état hors ligne)", () => {
    expect(shouldReloadOnForeground({ isTauri: true, isIOS: true, lastLoadedAt: now, now })).toBe(true);
  });
  it("web : seulement si les données ont plus de 2 min", () => {
    expect(shouldReloadOnForeground({ isTauri: false, isIOS: false, lastLoadedAt: now - 1000, now })).toBe(false);
    expect(shouldReloadOnForeground({ isTauri: false, isIOS: false, lastLoadedAt: now - FOREGROUND_STALE_MS - 1, now })).toBe(true);
    expect(shouldReloadOnForeground({ isTauri: false, isIOS: false, lastLoadedAt: null, now })).toBe(true);
  });
});
