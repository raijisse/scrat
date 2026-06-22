/** Last-known-good cache for read commands, so the iOS app renders offline.
 *  Scoped by profile (e.g. "regis") for per-profile reads, or "_global" for
 *  cross-profile reads like get_profiles. Keys: `scrat.cache.<scope>.<cmd>`. */
const PREFIX = "scrat.cache.";

export function writeCache(scope: string, cmd: string, value: unknown): void {
  try {
    localStorage.setItem(`${PREFIX}${scope}.${cmd}`, JSON.stringify(value));
  } catch {
    // localStorage full / unavailable — caching is best-effort, never fatal.
  }
}

export function readCache<T = unknown>(scope: string, cmd: string): T | undefined {
  const raw = localStorage.getItem(`${PREFIX}${scope}.${cmd}`);
  if (raw == null) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}
