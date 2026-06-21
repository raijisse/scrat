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
  const trimmed = url.trim();
  try { return new URL(trimmed).origin; } catch { return trimmed.replace(/\/+$/, ""); }
}
export function setPeer(p: Peer) {
  localStorage.setItem(KEY, JSON.stringify({ ...p, url: normalizePeerUrl(p.url) }));
}
export function clearPeer() { localStorage.removeItem(KEY); }
