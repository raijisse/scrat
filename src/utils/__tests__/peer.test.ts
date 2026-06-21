import { describe, it, expect, beforeEach } from "vitest";
import { getPeer, setPeer, clearPeer } from "../peer";
describe("peer config", () => {
  beforeEach(() => localStorage.clear());
  it("round-trips url + token", () => {
    setPeer({ url: "https://mac.tail.ts.net", token: "abc" });
    expect(getPeer()).toEqual({ url: "https://mac.tail.ts.net", token: "abc" });
  });
  it("returns null when unset (Local mode)", () => { expect(getPeer()).toBeNull(); });
  it("clears", () => { setPeer({ url: "u", token: "t" }); clearPeer(); expect(getPeer()).toBeNull(); });
});
