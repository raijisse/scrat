import { describe, it, expect } from "vitest";
import { resolveZones, ZONE_ORDER, type ZoneWeight } from "../tickerGeo";

describe("resolveZones", () => {
  it("returns the default breakdown for a known ticker", () => {
    expect(resolveZones("ESE.PA", {})).toEqual([{ zone: "Amérique du Nord", weight: 1 }]);
  });

  it("returns Non classé for an unknown ticker", () => {
    expect(resolveZones("XXX.PA", {})).toEqual([{ zone: "Non classé", weight: 1 }]);
  });

  it("prefers an override over the default table", () => {
    const overrides: Record<string, ZoneWeight[]> = { "ESE.PA": [{ zone: "Europe", weight: 1 }] };
    expect(resolveZones("ESE.PA", overrides)).toEqual([{ zone: "Europe", weight: 1 }]);
  });

  it("default WPEA weights sum to 1", () => {
    const sum = resolveZones("WPEA.PA", {}).reduce((s, z) => s + z.weight, 0);
    expect(sum).toBeCloseTo(1, 5);
  });

  it("exposes every zone in ZONE_ORDER", () => {
    expect(ZONE_ORDER).toContain("Chine");
    expect(ZONE_ORDER).toContain("Non classé");
  });
});
