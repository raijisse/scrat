import { describe, it, expect, beforeEach } from "vitest";
import {
  loadOverrides, loadMigrated, markMigrated, legacyPair, planLegacyUploads, legacyZones, tickerZoneKey,
  OVERRIDES_KEY, MIGRATED_KEY,
} from "../geoOverrides";

const europe = [{ zone: "Europe" as const, weight: 1 }];
const world = [{ zone: "Amérique du Nord" as const, weight: 0.7 }, { zone: "Europe" as const, weight: 0.3 }];

describe("geoOverrides (zones d'avant, sur l'appareil)", () => {
  beforeEach(() => localStorage.clear());

  it("returns {} when nothing stored", () => {
    expect(loadOverrides()).toEqual({});
  });

  it("returns {} on corrupt JSON", () => {
    localStorage.setItem(OVERRIDES_KEY, "{not json");
    expect(loadOverrides()).toEqual({});
  });

  it("remembers migrated pairs across calls", () => {
    expect(loadMigrated().size).toBe(0);
    markMigrated([legacyPair("regis", "CW8.PA")]);
    markMigrated([legacyPair("eva", "CW8.PA"), legacyPair("regis", "CW8.PA")]);
    expect([...loadMigrated()].sort()).toEqual(["eva|CW8.PA", "regis|CW8.PA"]);
    localStorage.setItem(MIGRATED_KEY, "nope");
    expect(loadMigrated().size).toBe(0);
  });

  it("keys server zones by profile in the foyer view only", () => {
    expect(tickerZoneKey(false, "regis", "CW8.PA")).toBe("CW8.PA");
    expect(tickerZoneKey(true, "regis", "CW8.PA")).toBe("regis:CW8.PA");
  });
});

describe("planLegacyUploads", () => {
  const holding = (profileId: string, ticker: string, foyer = true) => ({ profileId, ticker, key: tickerZoneKey(foyer, profileId, ticker) });

  it("uploads device zones once per profile holding the ticker", () => {
    const plan = planLegacyUploads(
      [holding("regis", "CW8.PA"), holding("regis", "CW8.PA"), holding("eva", "CW8.PA"), holding("eva", "AI.PA")],
      {},
      { "CW8.PA": world },
      new Set(),
    );
    expect(plan.uploads).toEqual([
      { profileId: "regis", ticker: "CW8.PA", zones: world },
      { profileId: "eva", ticker: "CW8.PA", zones: world },
    ]);
    expect(plan.settled).toEqual(["regis|CW8.PA", "eva|CW8.PA"]);
  });

  it("keeps zones already on the server and only settles the pair", () => {
    const plan = planLegacyUploads([holding("regis", "CW8.PA")], { "regis:CW8.PA": europe }, { "CW8.PA": world }, new Set());
    expect(plan.uploads).toEqual([]);
    expect(plan.settled).toEqual(["regis|CW8.PA"]);
  });

  it("does nothing for migrated pairs or tickers without device zones", () => {
    const plan = planLegacyUploads(
      [holding("regis", "CW8.PA"), holding("regis", "AI.PA")],
      {},
      { "CW8.PA": world, "AI.PA": [] },
      new Set(["regis|CW8.PA"]),
    );
    expect(plan).toEqual({ uploads: [], settled: [] });
  });
});

describe("legacyZones", () => {
  it("shows device zones until they are migrated for that profile", () => {
    const legacy = { "CW8.PA": world };
    expect(legacyZones(legacy, new Set(), "regis", "CW8.PA")).toEqual(world);
    expect(legacyZones(legacy, new Set(["regis|CW8.PA"]), "regis", "CW8.PA")).toBeUndefined();
    expect(legacyZones(legacy, new Set(["regis|CW8.PA"]), "eva", "CW8.PA")).toEqual(world);
    expect(legacyZones({}, new Set(), "regis", "CW8.PA")).toBeUndefined();
  });
});
