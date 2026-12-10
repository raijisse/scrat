import type { Account, Entry, Position, Project, Property } from "../types";

/** True when this profile holds nothing yet: a brand-new profile (the server
 *  no longer seeds demo accounts). Per-profile signals only — households live
 *  in a global file, so they are deliberately not checked. A project (the
 *  objective set at onboarding is one) means the profile is not blank. */
export function isBlankProfile(
  accounts: Account[],
  entries: Entry[],
  allPositions: Position[],
  projects: Project[],
  properties: Property[] = [],
): boolean {
  return projects.length === 0
    && accounts.length === 0
    && entries.length === 0
    && allPositions.length === 0
    && properties.length === 0;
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
