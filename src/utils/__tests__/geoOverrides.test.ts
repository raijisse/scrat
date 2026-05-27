import { describe, it, expect, beforeEach } from "vitest";
import { loadOverrides, saveOverride, clearOverride, OVERRIDES_KEY } from "../geoOverrides";

describe("geoOverrides", () => {
  beforeEach(() => localStorage.clear());

  it("returns {} when nothing stored", () => {
    expect(loadOverrides()).toEqual({});
  });

  it("saves and loads an override", () => {
    saveOverride("ESE.PA", [{ zone: "Europe", weight: 1 }]);
    expect(loadOverrides()["ESE.PA"]).toEqual([{ zone: "Europe", weight: 1 }]);
  });

  it("clears a single ticker override", () => {
    saveOverride("ESE.PA", [{ zone: "Europe", weight: 1 }]);
    clearOverride("ESE.PA");
    expect(loadOverrides()).toEqual({});
  });

  it("returns {} on corrupt JSON", () => {
    localStorage.setItem(OVERRIDES_KEY, "{not json");
    expect(loadOverrides()).toEqual({});
  });
});
