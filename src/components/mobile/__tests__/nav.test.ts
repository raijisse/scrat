import { describe, it, expect } from "vitest";
import { MOBILE_TABS, titleForPath } from "../nav";

describe("mobile nav", () => {
  it("expose 5 onglets dans l'ordre", () => {
    expect(MOBILE_TABS.map((t) => t.to)).toEqual(["/", "/investissements", "/livrets", "/immobilier", "/objectifs"]);
  });
  it("titre par route", () => {
    expect(titleForPath("/")).toBe("Accueil");
    expect(titleForPath("/investissements")).toBe("Actions & Fonds");
    expect(titleForPath("/crypto")).toBe("Crypto");
    expect(titleForPath("/settings")).toBe("Réglages");
    expect(titleForPath("/comptes/per")).toBe("Compte");
    expect(titleForPath("/inconnu")).toBe("Scrat");
  });
});
