import { describe, it, expect, beforeEach } from "vitest";
import { readCache, writeCache } from "../offlineCache";

beforeEach(() => localStorage.clear());

describe("offlineCache", () => {
  it("relit ce qui a été écrit (scopé)", () => {
    writeCache("regis", "get_all_data", { accounts: [{ id: "pea" }] });
    expect(readCache("regis", "get_all_data")).toEqual({ accounts: [{ id: "pea" }] });
  });

  it("renvoie undefined si jamais écrit", () => {
    expect(readCache("regis", "get_all_data")).toBeUndefined();
  });

  it("isole par scope (profil)", () => {
    writeCache("regis", "get_all_data", { v: 1 });
    writeCache("eva", "get_all_data", { v: 2 });
    expect(readCache("regis", "get_all_data")).toEqual({ v: 1 });
    expect(readCache("eva", "get_all_data")).toEqual({ v: 2 });
  });

  it("renvoie undefined sur JSON corrompu", () => {
    localStorage.setItem("scrat.cache.regis.get_all_data", "{not json");
    expect(readCache("regis", "get_all_data")).toBeUndefined();
  });
});
