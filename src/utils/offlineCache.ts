/** Cache offline « last-known-good » du thin-client iOS, pour afficher les
 *  dernières données quand le Mac est injoignable.
 *
 *  Backend **durable** : un fichier côté Rust (commandes `offline_cache_read/write`,
 *  rangé dans Application Support). Contrairement au `localStorage` de la WebView,
 *  il survit à la purge WebKit et aux mises à jour de l'app — seule une
 *  désinstallation complète l'efface.
 *
 *  Repli `localStorage` quand le runtime Tauri est indisponible (web, tests) :
 *  l'`invoke` Tauri rejette alors → on bascule sans bruit.
 *
 *  Clé = `"<scope>.<cmd>"` (scope = profil, ou `"_global"` pour get_profiles). */
const PREFIX = "scrat.cache.";
const keyOf = (scope: string, cmd: string) => `${scope}.${cmd}`;

export async function writeCache(scope: string, cmd: string, value: unknown): Promise<void> {
  const key = keyOf(scope, cmd);
  const payload = JSON.stringify(value);
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("offline_cache_write", { key, value: payload });
  } catch {
    // Pas de runtime Tauri (web/tests) → repli localStorage, best-effort.
    try {
      localStorage.setItem(`${PREFIX}${key}`, payload);
    } catch {
      /* localStorage plein/indispo : la mise en cache n'est jamais fatale. */
    }
  }
}

export async function readCache<T = unknown>(scope: string, cmd: string): Promise<T | undefined> {
  const key = keyOf(scope, cmd);
  let raw: string | null | undefined;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    // offline_cache_read renvoie Option<String> → null si le fichier est absent.
    raw = await invoke<string | null>("offline_cache_read", { key });
  } catch {
    raw = localStorage.getItem(`${PREFIX}${key}`);
  }
  if (raw == null) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}
