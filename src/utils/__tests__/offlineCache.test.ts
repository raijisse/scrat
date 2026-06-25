import { describe, it, expect, vi, beforeEach } from "vitest";

// On simule le runtime Tauri en mockant la commande locale. vi.hoisted évite la
// TDZ : la factory de vi.mock (hoistée) référence invokeMock défini ici.
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import { readCache, writeCache } from "../offlineCache";

describe("offlineCache — backend Rust durable (Tauri dispo)", () => {
  beforeEach(() => { invokeMock.mockReset(); localStorage.clear(); });

  it("writeCache appelle offline_cache_write (clé scope.cmd + JSON)", async () => {
    invokeMock.mockResolvedValue(undefined);
    await writeCache("regis", "get_all_data", { a: 1 });
    expect(invokeMock).toHaveBeenCalledWith("offline_cache_write", {
      key: "regis.get_all_data",
      value: JSON.stringify({ a: 1 }),
    });
  });

  it("readCache parse le JSON renvoyé par offline_cache_read", async () => {
    invokeMock.mockResolvedValue(JSON.stringify({ a: 1 }));
    expect(await readCache("regis", "get_all_data")).toEqual({ a: 1 });
  });

  it("readCache rend undefined quand le fichier est absent (null)", async () => {
    invokeMock.mockResolvedValue(null);
    expect(await readCache("regis", "get_all_data")).toBeUndefined();
  });
});

describe("offlineCache — repli localStorage (Tauri indisponible)", () => {
  // La commande Tauri rejette → offlineCache retombe sur localStorage.
  beforeEach(() => { invokeMock.mockReset().mockRejectedValue(new Error("no tauri")); localStorage.clear(); });

  it("relit ce qui a été écrit", async () => {
    await writeCache("regis", "get_all_data", { accounts: [{ id: "pea" }] });
    expect(await readCache("regis", "get_all_data")).toEqual({ accounts: [{ id: "pea" }] });
  });

  it("renvoie undefined si jamais écrit", async () => {
    expect(await readCache("regis", "get_all_data")).toBeUndefined();
  });

  it("isole par scope (profil)", async () => {
    await writeCache("regis", "get_all_data", { v: 1 });
    await writeCache("eva", "get_all_data", { v: 2 });
    expect(await readCache("regis", "get_all_data")).toEqual({ v: 1 });
    expect(await readCache("eva", "get_all_data")).toEqual({ v: 2 });
  });

  it("renvoie undefined sur JSON corrompu", async () => {
    localStorage.setItem("scrat.cache.regis.get_all_data", "{not json");
    expect(await readCache("regis", "get_all_data")).toBeUndefined();
  });
});
