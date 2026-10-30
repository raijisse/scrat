import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const KEY = "scrat.cumul.extra";

/** Le store s'initialise au chargement du module : on le ré-importe à neuf. */
async function freshStore() {
  vi.resetModules();
  return import("../cumulStore");
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("cumulStore", () => {
  it("persiste la sélection et la relit au démarrage", async () => {
    const a = await freshStore();
    expect(a.getExtraProfiles()).toEqual([]);
    a.setExtraProfiles(["eva"]);
    expect(a.getExtraProfiles()).toEqual(["eva"]);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(["eva"]);
    const b = await freshStore();
    expect(b.getExtraProfiles()).toEqual(["eva"]);
  });

  it("JSON corrompu ou non-tableau → []", async () => {
    localStorage.setItem(KEY, "{pas du json");
    expect((await freshStore()).getExtraProfiles()).toEqual([]);
    localStorage.setItem(KEY, JSON.stringify({ eva: true }));
    expect((await freshStore()).getExtraProfiles()).toEqual([]);
  });

  it("setItem qui lève → pas d'exception, état mémoire à jour", async () => {
    const s = await freshStore();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceeded"); });
    expect(() => s.setExtraProfiles(["eva"])).not.toThrow();
    expect(s.getExtraProfiles()).toEqual(["eva"]);
  });

  it("notifie les abonnés", async () => {
    const s = await freshStore();
    const cb = vi.fn();
    const unsub = s.subscribeCumul(cb);
    s.setExtraProfiles(["eva"]);
    expect(cb).toHaveBeenCalledTimes(1);
    unsub();
    s.setExtraProfiles([]);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
