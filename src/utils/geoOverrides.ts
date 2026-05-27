import type { ZoneWeight } from "./tickerGeo";

export const OVERRIDES_KEY = "scrat:tickerGeoOverrides";

export type Overrides = Record<string, ZoneWeight[]>;

export function loadOverrides(): Overrides {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Overrides) : {};
  } catch {
    return {};
  }
}

export function saveOverride(ticker: string, weights: ZoneWeight[]): Overrides {
  const next = { ...loadOverrides(), [ticker]: weights };
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(next));
  return next;
}

export function clearOverride(ticker: string): Overrides {
  const next = { ...loadOverrides() };
  delete next[ticker];
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(next));
  return next;
}
