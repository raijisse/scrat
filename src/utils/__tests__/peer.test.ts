import { describe, it, expect, beforeEach } from "vitest";
import { getPeer, setPeer, clearPeer } from "../peer";
describe("peer config", () => {
  beforeEach(() => localStorage.clear());
  it("round-trips url + token", () => {
    setPeer({ url: "https://mac.tail.ts.net", token: "abc" });
    expect(getPeer()).toEqual({ url: "https://mac.tail.ts.net", token: "abc" });
  });
  it("normalise l'url vers son origine (strip d'un path comme /settings)", () => {
    setPeer({ url: "https://mac.tail.ts.net/settings", token: "abc" });
    expect(getPeer()).toEqual({ url: "https://mac.tail.ts.net", token: "abc" });
  });
  it("strip aussi le slash final et les espaces", () => {
    setPeer({ url: "  https://mac.tail.ts.net/  ", token: "abc" });
    expect(getPeer()?.url).toBe("https://mac.tail.ts.net");
  });
  it("returns null when unset (Local mode)", () => { expect(getPeer()).toBeNull(); });
  it("clears", () => { setPeer({ url: "u", token: "t" }); clearPeer(); expect(getPeer()).toBeNull(); });
});
