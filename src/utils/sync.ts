import { isTauri, isIOS } from "../platform";

/**
 * Result of a peer sync attempt, mirroring the Rust `SyncResult`.
 * - `ok`: the sync completed without error.
 * - `changed`: the local store actually picked up new data from the peer.
 * - `message`: human-readable status (empty on the browser no-op).
 */
export interface SyncOutcome {
  ok: boolean;
  changed: boolean;
  message: string;
}

/**
 * Peer sync trigger.
 * - Desktop (Tauri): calls the `sync_now` Rust command, which pulls the peer's
 *   data over the network. Note the camelCase `peerUrl` → Rust `peer_url`
 *   mapping. Returns the command's `SyncResult` so callers can react to
 *   `changed` (e.g. only reload when something actually changed).
 * - Web: no-op. The web client already talks to a live server, so there is no
 *   local cache to refresh against a peer; returns `changed: false`.
 * Rejects with the error the command produces on failure (peer unreachable,
 * bad token, etc.) so callers can surface it inline.
 */
export async function syncNow(peer: { url: string; token: string }): Promise<SyncOutcome> {
  // Web : le client web est déjà live. iOS thin-client : la sync multi-maître
  // est RETIRÉE — l'iOS lit/écrit le Mac en direct (createIosInvoke). Déclencher
  // sync_now ici pousserait le store Rust LOCAL de l'iPhone (comptes démo à ids
  // colisionnants) vers le Mac → corruption. No-op sur iOS et sur le web.
  if (!isTauri || isIOS) return { ok: true, changed: false, message: "" };
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<SyncOutcome>("sync_now", { peerUrl: peer.url, token: peer.token });
}
