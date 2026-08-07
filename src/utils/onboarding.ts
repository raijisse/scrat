import type { Account, Entry, Position, UltimateTarget } from "../types";

// The 4 demo accounts seeded by the backend default_data().
const SEEDED_IDS = ["livret-a", "per", "pee", "pea"];

/** True when this profile's data is the untouched seeded demo (per-profile signals
 *  only — households live in a global file, so they are deliberately not checked). */
export function isUntouchedDemo(
  accounts: Account[],
  entries: Entry[],
  allPositions: Position[],
  ultimateTarget: UltimateTarget | null,
): boolean {
  return ultimateTarget == null
    && entries.length === 0
    && allPositions.length === 0
    && accounts.length === SEEDED_IDS.length
    && accounts.every((a) => SEEDED_IDS.includes(a.id));
}

export function onboardingKey(profile: string): string {
  return `scrat-onboarding-done.${profile}`;
}
export function isOnboardingDone(profile: string): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(onboardingKey(profile)) === "true";
}
export function markOnboardingDone(profile: string): void {
  localStorage.setItem(onboardingKey(profile), "true");
}

// Global (not per-profile): the tour is a first-app-open experience, run once
// ever — creating a later profile must not re-trigger it.
export function tourKey(): string {
  return "scrat-tour-done";
}
export function isTourDone(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(tourKey()) === "true";
}
export function markTourDone(): void {
  localStorage.setItem(tourKey(), "true");
}
