export interface Peer { url: string; token: string }
const KEY = "scrat.peer";
export function getPeer(): Peer | null {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  try { const p = JSON.parse(raw); return p.url && p.token ? p : null; } catch { return null; }
}
export function setPeer(p: Peer) { localStorage.setItem(KEY, JSON.stringify(p)); }
export function clearPeer() { localStorage.removeItem(KEY); }
