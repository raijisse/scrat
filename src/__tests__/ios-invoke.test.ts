import { describe, it, expect, vi, beforeEach } from "vitest";
import { createIosInvoke, OfflineError } from "../ios-invoke";
import { getOffline, setOffline } from "../utils/offline";
import { readCache } from "../utils/offlineCache";

function fakeApi(overrides: Record<string, any> = {}) {
  return {
    getProfiles: vi.fn().mockResolvedValue([{ id: "regis" }]),
    getAllData: vi.fn().mockResolvedValue({ accounts: [{ id: "pea" }] }),
    addEntry: vi.fn().mockResolvedValue({ id: "e1" }),
    ...overrides,
  } as any;
}

// Appareil où un profil a déjà été choisi (persisté par web-invoke).
beforeEach(() => { localStorage.clear(); localStorage.setItem("scrat-current-profile", "regis"); setOffline(false); });

describe("createIosInvoke", () => {
  it("lecture OK → met en cache + offline reste false", async () => {
    const invoke = createIosInvoke(fakeApi());
    const data = await invoke("get_all_data");
    expect(data).toEqual({ accounts: [{ id: "pea" }] });
    expect(getOffline()).toBe(false);
    expect(await readCache("regis", "get_all_data")).toEqual({ accounts: [{ id: "pea" }] });
  });

  it("lecture échec réseau → offline=true + renvoie le cache", async () => {
    const ok = createIosInvoke(fakeApi());
    await ok("get_all_data"); // amorce le cache

    const failing = createIosInvoke(fakeApi({
      getAllData: vi.fn().mockRejectedValue(new TypeError("Load failed")),
    }));
    const data = await failing("get_all_data");
    expect(getOffline()).toBe(true);
    expect(data).toEqual({ accounts: [{ id: "pea" }] }); // depuis le cache
  });

  it("get_all_data écrit le cache sous le scope du profileId demandé", async () => {
    const invoke = createIosInvoke(fakeApi());
    await invoke("get_all_data", { profileId: "eva" });
    expect(await readCache("eva", "get_all_data")).toEqual({ accounts: [{ id: "pea" }] });
    expect(await readCache("regis", "get_all_data")).toBeUndefined();
  });

  it("get_all_data offline : relit le cache du profileId demandé", async () => {
    await createIosInvoke(fakeApi({
      getAllData: vi.fn().mockResolvedValue({ accounts: [{ id: "eva-cto" }] }),
    }))("get_all_data", { profileId: "eva" });

    const failing = createIosInvoke(fakeApi({
      getAllData: vi.fn().mockRejectedValue(new TypeError("Load failed")),
    }));
    expect(await failing("get_all_data", { profileId: "eva" })).toEqual({ accounts: [{ id: "eva-cto" }] });
    await expect(failing("get_all_data")).rejects.toBeInstanceOf(TypeError); // profil courant sans cache
  });

  it("lecture échec réseau SANS cache → relève l'erreur", async () => {
    const failing = createIosInvoke(fakeApi({
      getAllData: vi.fn().mockRejectedValue(new TypeError("Load failed")),
    }));
    await expect(failing("get_all_data")).rejects.toBeInstanceOf(TypeError);
    expect(getOffline()).toBe(true);
  });

  it("écriture quand offline déjà connu → OfflineError sans tentative", async () => {
    setOffline(true);
    const api = fakeApi();
    const invoke = createIosInvoke(api);
    await expect(invoke("add_entry", { accountId: "pea", date: "2026-01-01", contribution: 0, balance: 1 }))
      .rejects.toBeInstanceOf(OfflineError);
    expect(api.addEntry).not.toHaveBeenCalled();
  });

  it("écriture qui échoue réseau → offline=true + OfflineError", async () => {
    const invoke = createIosInvoke(fakeApi({
      addEntry: vi.fn().mockRejectedValue(new TypeError("Load failed")),
    }));
    await expect(invoke("add_entry", { accountId: "pea", date: "2026-01-01", contribution: 0, balance: 1 }))
      .rejects.toBeInstanceOf(OfflineError);
    expect(getOffline()).toBe(true);
  });

  it("erreur HTTP non réseau (401) → propagée, offline reste false", async () => {
    const invoke = createIosInvoke(fakeApi({
      getAllData: vi.fn().mockRejectedValue(new Error("Unauthorized")),
    }));
    await expect(invoke("get_all_data")).rejects.toThrow("Unauthorized");
    expect(getOffline()).toBe(false);
  });

  it.each(["apply_operation", "update_operation", "delete_operation"])(
    "%s est une écriture : refusée hors ligne sans tentative",
    async (cmd) => {
      setOffline(true);
      const api = fakeApi({ applyOperation: vi.fn(), updateOperation: vi.fn(), deleteOperation: vi.fn() });
      const invoke = createIosInvoke(api);
      await expect(invoke(cmd, { ops: [], operationId: "o1", op: {} })).rejects.toBeInstanceOf(OfflineError);
      expect(api.applyOperation).not.toHaveBeenCalled();
      expect(api.updateOperation).not.toHaveBeenCalled();
      expect(api.deleteOperation).not.toHaveBeenCalled();
    },
  );

  it.each(["set_account_asset_class", "set_position_asset_class"])(
    "%s est une écriture : refusée hors ligne sans tentative",
    async (cmd) => {
      setOffline(true);
      const invoke = createIosInvoke(fakeApi());
      await expect(invoke(cmd, { accountId: "a", positionId: "p", assetClass: "stocks" }))
        .rejects.toBeInstanceOf(OfflineError);
    },
  );
});
