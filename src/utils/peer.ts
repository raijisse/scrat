export interface Peer { url: string; token: string }
const KEY = "scrat.peer";
export function getPeer(): Peer | null {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  try { const p = JSON.parse(raw); return p.url && p.token ? p : null; } catch { return null; }
}
/** Réduit l'URL du pair à son origine (scheme + host + port), sans path/query/hash.
 *  Évite le piège du copier-coller depuis la barre d'adresse (ex. ".../settings"),
 *  car sync_now ajoute "/api/sync" derrière. Si l'URL est invalide, on retombe
 *  sur la saisie nettoyée (espaces + slash final). */
export function normalizePeerUrl(url: string): string {
  let trimmed = url.trim();
  // Tolère l'absence de schéma (ex. « scrat.xxx.ts.net ») : sans lui, new URL()
  // échoue et on repartait sur une URL relative bancale → fetch cassé. On préfixe
  // https:// (le serveur n'est exposé qu'en HTTPS via `tailscale serve`).
  if (trimmed && !/^https?:\/\//i.test(trimmed)) trimmed = "https://" + trimmed;
  try { return new URL(trimmed).origin; } catch { return trimmed.replace(/\/+$/, ""); }
}
export function setPeer(p: Peer) {
  localStorage.setItem(KEY, JSON.stringify({ ...p, url: normalizePeerUrl(p.url) }));
}
export function clearPeer() { localStorage.removeItem(KEY); }
