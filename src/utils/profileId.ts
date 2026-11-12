/** Strips accents: NFD decomposes accented letters into base letter + combining
 *  mark (code points 0x0300-0x036F); dropping those code points de-accents the
 *  string (e.g. "e" + U+0301 -> "e") without relying on a locale table. */
export function deaccent(s: string): string {
  return Array.from(s.normalize("NFD"))
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code < 0x0300 || code > 0x036f;
    })
    .join("");
}

/** Slugifies a display name into a URL-safe profile id: lowercase, accents
 *  stripped, any run of non-alphanumeric characters collapsed to a single
 *  "-", leading/trailing "-" trimmed. Falls back to "profil" when the name
 *  has no alphanumeric characters at all (e.g. only emoji/punctuation). */
export function slugify(name: string): string {
  const deaccented = deaccent(name);
  // Capped at 40 characters (the server accepts ids up to 64, and
  // uniqueProfileId may still append "-N").
  const base = deaccented
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base || "profil";
}

/** Builds a profile id from `name` that doesn't collide with any id in
 *  `existingIds`: the base slug, then "-2", "-3", ... until unique. PURE/TESTABLE. */
export function uniqueProfileId(name: string, existingIds: string[]): string {
  const taken = [...existingIds, ...RESERVED_PROFILE_IDS];
  const base = slugify(name);
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Folder names of the data dir that the server refuses as profile ids
 *  (mirror of storage::RESERVED_PROFILE_IDS in src-tauri/src/storage/model.rs). */
export const RESERVED_PROFILE_IDS = ["cache", "config", "profiles", "households", "shares"];

/** Small on-charter palette (accents already used elsewhere in the app --
 *  AssetAllocationCard/GeoDonut) cycled by current profile count so each
 *  new profile gets a visually distinct avatar color. */
const PROFILE_COLOR_PALETTE = ["#7c3aed", "#f472b6", "#06b6d4", "#f59e0b", "#20b2aa", "#eab308"];

export function nextProfileColor(existingProfileCount: number): string {
  return PROFILE_COLOR_PALETTE[existingProfileCount % PROFILE_COLOR_PALETTE.length];
}

/** Picks the profile to open on this device: the remembered one if it still
 *  exists, else the instance's first profile, else "" (fresh install: the
 *  onboarding creates the first profile). When the list is unknown (offline
 *  cold start), the remembered choice is trusted as-is. PURE/TESTABLE. */
export function resolveCurrentProfile(stored: string, profiles: { id: string }[] | null): string {
  if (profiles === null) return stored;
  if (stored && profiles.some((p) => p.id === stored)) return stored;
  return profiles[0]?.id ?? "";
}
