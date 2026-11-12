import type { Household, Profile, ShareLink } from "../../types";
import { fmtSince } from "../../utils/perfDisplay";

/** Logique de Réglages › Partage, sans rendu. */

/** Lien à ouvrir : la page du serveur avec le code du lien. */
export function shareUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/?token=${encodeURIComponent(token)}`;
}

/** Lien d'avant le périmètre : il ouvre tous les profils (à recréer). */
export function isLegacy(s: ShareLink): boolean {
  return !s.profile_id && !s.household_id;
}

/** « Foyer Camille & Sam » ; un libellé qui dit déjà « Foyer » reste tel quel. */
const foyerLabel = (h: Household) => (/^foyer\b/i.test(h.label.trim()) ? h.label.trim() : `Foyer ${h.label.trim()}`);

export function targetLabel(s: ShareLink, profiles: Profile[], households: Household[]): string {
  if (s.profile_id) return profiles.find((p) => p.id === s.profile_id)?.name ?? s.profile_id;
  if (s.household_id) {
    const h = households.find((x) => x.id === s.household_id);
    return h ? foyerLabel(h) : "Foyer";
  }
  return "Tous les profils";
}

/** Ce qu'un nouveau lien peut viser : `p:<profil>` ou `h:<foyer>`. */
export function shareTargets(profiles: Profile[], households: Household[]): { value: string; label: string }[] {
  return [
    ...profiles.map((p) => ({ value: `p:${p.id}`, label: p.name })),
    ...households.map((h) => ({ value: `h:${h.id}`, label: foyerLabel(h) })),
  ];
}

/** `p:eva` → { profileId }, `h:f` → { householdId }. */
export function parseTarget(value: string): { profileId?: string; householdId?: string } {
  if (value.startsWith("p:")) return { profileId: value.slice(2) };
  if (value.startsWith("h:")) return { householdId: value.slice(2) };
  return {};
}

export const EXPIRY_CHOICES = [
  { value: "never", label: "Jamais" },
  { value: "7", label: "7 jours" },
  { value: "30", label: "30 jours" },
  { value: "365", label: "1 an" },
] as const;

export type ExpiryChoice = (typeof EXPIRY_CHOICES)[number]["value"];

export function expiryIso(choice: ExpiryChoice, now: Date = new Date()): string | null {
  if (choice === "never") return null;
  return new Date(now.getTime() + Number(choice) * 86_400_000).toISOString();
}

export function isExpired(s: ShareLink, now: Date = new Date()): boolean {
  return !!s.expires_at && new Date(s.expires_at).getTime() <= now.getTime();
}

export function expiryLabel(s: ShareLink, now: Date = new Date()): string {
  if (!s.expires_at) return "sans expiration";
  if (isExpired(s, now)) return "expiré";
  return `jusqu'au ${fmtSince(s.expires_at.slice(0, 10))}`;
}

/** Actifs d'abord, puis les plus récents. */
export function sortShares(shares: ShareLink[], now: Date = new Date()): ShareLink[] {
  return [...shares].sort(
    (a, b) => Number(isExpired(a, now)) - Number(isExpired(b, now)) || b.created_at.localeCompare(a.created_at),
  );
}
