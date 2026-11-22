import type { ZoneWeight } from "./tickerGeo";

/**
 * Zones géographiques saisies avant leur passage au serveur (2026-11) : le
 * localStorage de chaque appareil, communes à tous les profils. Plus jamais
 * écrites ; lues pour être reprises une fois par profil (`planLegacyUploads`),
 * et affichées en attendant.
 */
export const OVERRIDES_KEY = "scrat:tickerGeoOverrides";
/** Paires « profil|ticker » reprises, ou déjà tranchées par le serveur. */
export const MIGRATED_KEY = "scrat:tickerGeoMigrated";

export type Overrides = Record<string, ZoneWeight[]>;

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadOverrides(): Overrides {
  const parsed = readJson(OVERRIDES_KEY);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Overrides) : {};
}

export const legacyPair = (profileId: string, ticker: string) => `${profileId}|${ticker}`;

export function loadMigrated(): Set<string> {
  const parsed = readJson(MIGRATED_KEY);
  return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
}

export function markMigrated(pairs: string[]): void {
  if (pairs.length === 0) return;
  const next = loadMigrated();
  pairs.forEach((p) => next.add(p));
  try {
    localStorage.setItem(MIGRATED_KEY, JSON.stringify([...next]));
  } catch {
    // Stockage indisponible : la reprise se refera, sans effet (le serveur tranche).
  }
}

/** Clé d'un ticker dans `AppData.tickerZones` : préfixée par le profil en foyer. */
export function tickerZoneKey(foyer: boolean, profileId: string, ticker: string): string {
  return foyer ? `${profileId}:${ticker}` : ticker;
}

/** Zones de l'appareil encore à montrer pour ce profil (pas encore reprises). */
export function legacyZones(legacy: Overrides, migrated: Set<string>, profileId: string, ticker: string): ZoneWeight[] | undefined {
  const zones = legacy[ticker];
  return zones?.length && !migrated.has(legacyPair(profileId, ticker)) ? zones : undefined;
}

export interface Holding {
  profileId: string;
  ticker: string;
  /** Clé du ticker dans les zones du serveur (`tickerZoneKey`). */
  key: string;
}

export interface LegacyPlan {
  uploads: { profileId: string; ticker: string; zones: ZoneWeight[] }[];
  /** Paires à marquer reprises une fois les envois faits. */
  settled: string[];
}

/** Reprise des zones de l'appareil : une fois par profil qui détient le
 *  ticker ; des zones déjà sur le serveur l'emportent (rien n'est envoyé). */
export function planLegacyUploads(
  holdings: Holding[],
  server: Record<string, ZoneWeight[]>,
  legacy: Overrides,
  migrated: Set<string>,
): LegacyPlan {
  const plan: LegacyPlan = { uploads: [], settled: [] };
  const seen = new Set<string>();
  for (const h of holdings) {
    const pair = legacyPair(h.profileId, h.ticker);
    if (seen.has(pair)) continue;
    seen.add(pair);
    const zones = legacyZones(legacy, migrated, h.profileId, h.ticker);
    if (!zones) continue;
    if (!server[h.key]?.length) plan.uploads.push({ profileId: h.profileId, ticker: h.ticker, zones });
    plan.settled.push(pair);
  }
  return plan;
}
