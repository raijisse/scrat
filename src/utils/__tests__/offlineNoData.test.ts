import { describe, it, expect } from "vitest";
import { computeOfflineNoData } from "../offlineNoData";

describe("computeOfflineNoData", () => {
  it("vrai : iOS hors-ligne, jamais chargé, pas en cours", () => {
    expect(computeOfflineNoData({ isIOS: true, offline: true, everLoaded: false, loading: false })).toBe(true);
  });

  it("faux dès qu'on a déjà chargé des données (on montre le cache)", () => {
    expect(computeOfflineNoData({ isIOS: true, offline: true, everLoaded: true, loading: false })).toBe(false);
  });

  it("faux pendant le chargement (pas d'écran de secours qui clignote)", () => {
    expect(computeOfflineNoData({ isIOS: true, offline: true, everLoaded: false, loading: true })).toBe(false);
  });

  it("faux en ligne", () => {
    expect(computeOfflineNoData({ isIOS: true, offline: false, everLoaded: false, loading: false })).toBe(false);
  });

  it("faux hors iOS (le desktop ne passe jamais offline)", () => {
    expect(computeOfflineNoData({ isIOS: false, offline: true, everLoaded: false, loading: false })).toBe(false);
  });
});
