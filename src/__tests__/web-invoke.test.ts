import { describe, it, expect, vi } from "vitest";
import { createWebApiInvoke } from "../web-invoke";

function fakeApi() {
  return {
    getProfiles: vi.fn().mockResolvedValue([{ id: "alice" }]),
    getAllData: vi.fn().mockResolvedValue({ accounts: [] }),
    addEntry: vi.fn().mockResolvedValue({ id: "e1" }),
    simulatePerContribution: vi.fn().mockResolvedValue({ saving: 90, marginal_rate: 0.3, deductible_capped: false }),
  } as any;
}

/** Stockage en mémoire (isolé par test), éventuellement pré-rempli avec un profil courant. */
function memoryStore(current?: string): Storage {
  const m = new Map<string, string>();
  if (current) m.set("scrat-current-profile", current);
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
  } as unknown as Storage;
}

describe("createWebApiInvoke", () => {
  it("route get_profiles → api.getProfiles", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("get_profiles");
    expect(api.getProfiles).toHaveBeenCalled();
  });

  it("get/set_current_profile gère l'état local et expose currentProfile()", async () => {
    const api = fakeApi();
    const { invoke, currentProfile } = createWebApiInvoke(api, memoryStore());
    expect(await invoke("get_current_profile")).toBe(""); // aucun profil choisi : plus de défaut « regis »
    await invoke("set_current_profile", { profileId: "eva" });
    expect(currentProfile()).toBe("eva");
    expect(await invoke("get_current_profile")).toBe("eva");
  });

  it("le profil courant survit à un rechargement (persisté)", async () => {
    const store = memoryStore();
    const first = createWebApiInvoke(fakeApi(), store);
    await first.invoke("set_current_profile", { profileId: "eva" });
    // Nouveau chargement de la page : nouvelle instance, même stockage.
    const second = createWebApiInvoke(fakeApi(), store);
    expect(await second.invoke("get_current_profile")).toBe("eva");
    expect(second.currentProfile()).toBe("eva");
  });

  it("stockage indisponible (navigation privée) : ne casse pas, garde l'état en mémoire", async () => {
    const throwing = {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
      removeItem: () => { throw new Error("denied"); },
    } as unknown as Storage;
    const { invoke } = createWebApiInvoke(fakeApi(), throwing);
    expect(await invoke("get_current_profile")).toBe("");
    await invoke("set_current_profile", { profileId: "eva" });
    expect(await invoke("get_current_profile")).toBe("eva");
  });

  it("route get_all_data avec le profil courant", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("set_current_profile", { profileId: "eva" });
    await invoke("get_all_data");
    expect(api.getAllData).toHaveBeenCalledWith("eva");
  });

  it("route rename_profile / delete_profile vers l'API", async () => {
    const api = fakeApi();
    api.renameProfile = vi.fn().mockResolvedValue({ id: "eva", name: "Éva", color: "#f00" });
    api.deleteProfile = vi.fn().mockResolvedValue({ deleted: "eva" });
    const { invoke } = createWebApiInvoke(api, memoryStore());
    await invoke("rename_profile", { profileId: "eva", name: "Éva" });
    expect(api.renameProfile).toHaveBeenCalledWith("eva", "Éva");
    await invoke("delete_profile", { profileId: "eva" });
    expect(api.deleteProfile).toHaveBeenCalledWith("eva");
  });

  it("route export_data / import_data / import_entries (profil courant)", async () => {
    const api = fakeApi();
    api.exportData = vi.fn().mockResolvedValue({ format: "scrat-export" });
    api.importData = vi.fn().mockResolvedValue({ profiles: 1, backup: "_backups/x" });
    api.importEntries = vi.fn().mockResolvedValue({ added: 1, skipped: 0 });
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    expect(await invoke("export_data")).toEqual({ format: "scrat-export" });
    await invoke("import_data", { bundle: { format: "scrat-export" } });
    expect(api.importData).toHaveBeenCalledWith({ format: "scrat-export" });
    const entries = [{ accountId: "a1", date: "2026-01-31", contribution: 0, balance: 10 }];
    await invoke("import_entries", { entries });
    expect(api.importEntries).toHaveBeenCalledWith("alice", entries);
  });

  it("supprimer le profil courant oublie la sélection persistée", async () => {
    const api = fakeApi();
    api.deleteProfile = vi.fn().mockResolvedValue({ deleted: "eva" });
    const store = memoryStore();
    const { invoke } = createWebApiInvoke(api, store);
    await invoke("set_current_profile", { profileId: "eva" });
    await invoke("delete_profile", { profileId: "eva" });
    expect(await invoke("get_current_profile")).toBe("");
    expect(await createWebApiInvoke(fakeApi(), store).invoke("get_current_profile")).toBe("");
  });

  it("get_all_data avec profileId appelle api.getAllData(profileId)", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("get_all_data", { profileId: "eva" });
    expect(api.getAllData).toHaveBeenCalledWith("eva");
  });

  it("get_all_data sans argument appelle api.getAllData(<courant>)", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("get_all_data");
    expect(api.getAllData).toHaveBeenCalledWith("alice");
  });

  it("route simulate_per_contribution (câblage mobile du simulateur PER)", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("simulate_per_contribution", { householdId: "foyer-1", extra: 300 });
    expect(api.simulatePerContribution).toHaveBeenCalledWith("alice", "foyer-1", 300);
  });

  it("route une écriture (add_entry) avec ses args, deductible inclus", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    // Régression : le flag deductible (versement PER) doit être transmis, pas jeté.
    await invoke("add_entry", { accountId: "per", date: "2026-01-01", contribution: 10, balance: 100, deductible: true });
    expect(api.addEntry).toHaveBeenCalledWith("alice", "per", "2026-01-01", 10, 100, true);
  });

  it("route les setters de classe d'actif avec le profil courant", async () => {
    const api = fakeApi();
    api.setPositionAssetClass = vi.fn().mockResolvedValue(true);
    api.setAccountAssetClass = vi.fn().mockResolvedValue(true);
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("set_position_asset_class", { positionId: "p1", assetClass: "bonds" });
    expect(api.setPositionAssetClass).toHaveBeenCalledWith("alice", "p1", "bonds");
    await invoke("set_account_asset_class", { accountId: "a1", assetClass: null });
    expect(api.setAccountAssetClass).toHaveBeenCalledWith("alice", "a1", null);
  });

  it("route add_account/update_account avec totalDeposits", async () => {
    const api = fakeApi();
    api.addAccount = vi.fn().mockResolvedValue({ id: "a1" });
    api.updateAccount = vi.fn().mockResolvedValue(true);
    const { invoke } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("add_account", { label: "PER", envelopeType: "per", initialBalance: 0, target: 0, totalDeposits: 3405 });
    expect(api.addAccount).toHaveBeenCalledWith("alice", "PER", "per", 0, 0, null, 3405);
    await invoke("update_account", { accountId: "a1", label: "PER", envelopeType: "per", initialBalance: 3750, totalDeposits: 3905 });
    expect(api.updateAccount).toHaveBeenCalledWith("alice", "a1", "PER", "per", null, 3750, 3905);
  });

  it("modifier / supprimer un compte : le titulaire cité (foyer), sinon le courant", async () => {
    const api = fakeApi();
    api.updateAccount = vi.fn().mockResolvedValue(true);
    api.deleteAccount = vi.fn().mockResolvedValue(true);
    api.setAccountAssetClass = vi.fn().mockResolvedValue(true);
    const { invoke, currentProfile } = createWebApiInvoke(api, memoryStore("alice"));
    await invoke("update_account", { profileId: "sam", accountId: "cto", label: "CTO", envelopeType: "cto", initialBalance: 0 });
    expect(api.updateAccount).toHaveBeenCalledWith("sam", "cto", "CTO", "cto", null, 0, null);
    await invoke("set_account_asset_class", { profileId: "sam", accountId: "cto", assetClass: "crypto" });
    expect(api.setAccountAssetClass).toHaveBeenCalledWith("sam", "cto", "crypto");
    await invoke("delete_account", { profileId: "sam", accountId: "cto" });
    expect(api.deleteAccount).toHaveBeenCalledWith("sam", "cto");
    await invoke("delete_account", { accountId: "pea" });
    expect(api.deleteAccount).toHaveBeenLastCalledWith("alice", "pea");
    expect(currentProfile()).toBe("alice");
  });

  it("opérations : le profil cité (foyer), sinon le courant ; jamais de bascule du profil courant", async () => {
    const api = fakeApi();
    api.applyOperation = vi.fn().mockResolvedValue([]);
    api.updateOperation = vi.fn().mockResolvedValue({});
    api.deleteOperation = vi.fn().mockResolvedValue(true);
    const { invoke, currentProfile } = createWebApiInvoke(api, memoryStore("alice"));
    const op = { kind: "deposit", account_id: "livret-a", date: "2026-11-12", amount: 10 };
    await invoke("apply_operation", { ops: [op] });
    expect(api.applyOperation).toHaveBeenCalledWith("alice", [op], [], null, []);
    await invoke("apply_operation", { profileId: "sam", ops: [op], replaces: ["o1"], expectedCash: 120 });
    expect(api.applyOperation).toHaveBeenLastCalledWith("sam", [op], ["o1"], 120, []);
    // Faire le point : les échéances confirmées avec le relevé, dans la même requête.
    const confirms = [{ plan_id: "dca", date: "2026-11-05" }];
    await invoke("apply_operation", { profileId: "sam", ops: [op], confirms });
    expect(api.applyOperation).toHaveBeenLastCalledWith("sam", [op], [], null, confirms);
    await invoke("update_operation", { profileId: "sam", operationId: "o1", op, expectedCash: 5 });
    expect(api.updateOperation).toHaveBeenCalledWith("sam", "o1", op, 5);
    await invoke("delete_operation", { operationId: "o2" });
    expect(api.deleteOperation).toHaveBeenCalledWith("alice", "o2");
    expect(currentProfile()).toBe("alice");
  });
});
