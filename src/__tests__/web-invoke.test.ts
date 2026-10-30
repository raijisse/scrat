import { describe, it, expect, vi } from "vitest";
import { createWebApiInvoke } from "../web-invoke";

function fakeApi() {
  return {
    getProfiles: vi.fn().mockResolvedValue([{ id: "regis" }]),
    getAllData: vi.fn().mockResolvedValue({ accounts: [] }),
    addEntry: vi.fn().mockResolvedValue({ id: "e1" }),
    simulatePerContribution: vi.fn().mockResolvedValue({ saving: 90, marginal_rate: 0.3, deductible_capped: false }),
  } as any;
}

describe("createWebApiInvoke", () => {
  it("route get_profiles → api.getProfiles", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("get_profiles");
    expect(api.getProfiles).toHaveBeenCalled();
  });

  it("get/set_current_profile gère l'état local et expose currentProfile()", async () => {
    const api = fakeApi();
    const { invoke, currentProfile } = createWebApiInvoke(api);
    expect(await invoke("get_current_profile")).toBe("regis"); // défaut
    await invoke("set_current_profile", { profileId: "eva" });
    expect(currentProfile()).toBe("eva");
    expect(await invoke("get_current_profile")).toBe("eva");
  });

  it("route get_all_data avec le profil courant", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("set_current_profile", { profileId: "eva" });
    await invoke("get_all_data");
    expect(api.getAllData).toHaveBeenCalledWith("eva");
  });

  it("get_all_data avec profileId appelle api.getAllData(profileId)", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("get_all_data", { profileId: "eva" });
    expect(api.getAllData).toHaveBeenCalledWith("eva");
  });

  it("get_all_data sans argument appelle api.getAllData(<courant>)", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("get_all_data");
    expect(api.getAllData).toHaveBeenCalledWith("regis");
  });

  it("route simulate_per_contribution (câblage mobile du simulateur PER)", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("simulate_per_contribution", { householdId: "foyer-1", extra: 300 });
    expect(api.simulatePerContribution).toHaveBeenCalledWith("regis", "foyer-1", 300);
  });

  it("route une écriture (add_entry) avec ses args, deductible inclus", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    // Régression : le flag deductible (versement PER) doit être transmis, pas jeté.
    await invoke("add_entry", { accountId: "per", date: "2026-01-01", contribution: 10, balance: 100, deductible: true });
    expect(api.addEntry).toHaveBeenCalledWith("regis", "per", "2026-01-01", 10, 100, true);
  });

  it("route les setters de classe d'actif avec le profil courant", async () => {
    const api = fakeApi();
    api.setPositionAssetClass = vi.fn().mockResolvedValue(true);
    api.setAccountAssetClass = vi.fn().mockResolvedValue(true);
    const { invoke } = createWebApiInvoke(api);
    await invoke("set_position_asset_class", { positionId: "p1", assetClass: "bonds" });
    expect(api.setPositionAssetClass).toHaveBeenCalledWith("regis", "p1", "bonds");
    await invoke("set_account_asset_class", { accountId: "a1", assetClass: null });
    expect(api.setAccountAssetClass).toHaveBeenCalledWith("regis", "a1", null);
  });

  it("route add_account/update_account avec totalDeposits", async () => {
    const api = fakeApi();
    api.addAccount = vi.fn().mockResolvedValue({ id: "a1" });
    api.updateAccount = vi.fn().mockResolvedValue(true);
    const { invoke } = createWebApiInvoke(api);
    await invoke("add_account", { label: "PER", envelopeType: "per", initialBalance: 0, target: 0, totalDeposits: 3405 });
    expect(api.addAccount).toHaveBeenCalledWith("regis", "PER", "per", 0, 0, null, 3405);
    await invoke("update_account", { accountId: "a1", label: "PER", envelopeType: "per", initialBalance: 3750, totalDeposits: 3905 });
    expect(api.updateAccount).toHaveBeenCalledWith("regis", "a1", "PER", "per", null, 3750, 3905);
  });
});
