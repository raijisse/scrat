import { describe, it, expect } from "vitest";
import { resolveZones, ZONE_ORDER, type ZoneWeight } from "../tickerGeo";
import { computeGeoBreakdown } from "../geo";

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

const resolve = (t: string) => resolveZones(t, {});

describe("computeGeoBreakdown", () => {
  it("returns empty breakdown for no lines", () => {
    const r = computeGeoBreakdown([], resolve);
    expect(r.total).toBe(0);
    expect(r.byZone).toEqual([]);
    expect(r.unclassified).toBe(0);
  });

  it("uses marketValue and assigns a mono-zone line fully", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "ESE.PA", marketValue: 1000, shares: 1, avgCost: 1 }],
      resolve,
    );
    expect(r.total).toBe(1000);
    expect(r.byZone[0]).toEqual({ zone: "Amérique du Nord", value: 1000, pct: 100 });
  });

  it("falls back to shares*avgCost when marketValue is null", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "ESE.PA", marketValue: null, shares: 2, avgCost: 50 }],
      resolve,
    );
    expect(r.total).toBe(100);
  });

  it("splits a multi-zone ticker by weight", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "WPEA.PA", marketValue: 1000, shares: 1, avgCost: 1 }],
      resolve,
    );
    const us = r.byZone.find((s) => s.zone === "Amérique du Nord");
    expect(us?.value).toBeCloseTo(700, 5);
    expect(us?.pct).toBeCloseTo(70, 5);
  });

  it("reports unclassified value for unknown tickers", () => {
    const r = computeGeoBreakdown(
      [{ ticker: "ZZZ.PA", marketValue: 500, shares: 1, avgCost: 1 }],
      resolve,
    );
    expect(r.unclassified).toBe(500);
  });

  it("sorts zones by value descending", () => {
    const r = computeGeoBreakdown(
      [
        { ticker: "ESE.PA", marketValue: 100, shares: 1, avgCost: 1 }, // Amérique du Nord
        { ticker: "EUEAA.XC", marketValue: 300, shares: 1, avgCost: 1 }, // Europe
      ],
      resolve,
    );
    expect(r.byZone[0].zone).toBe("Europe");
  });
});
