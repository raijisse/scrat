import { useSyncExternalStore } from "react";

/** Global "Mac unreachable → read-only" flag. Set by the iOS invoke layer
 *  (src/ios-invoke.ts) on network failure, cleared on the next successful
 *  network call. The web/desktop paths never set it. */
let _offline = false;
const subscribers = new Set<() => void>();

export function getOffline(): boolean {
  return _offline;
}

export function setOffline(value: boolean): void {
  if (value === _offline) return;
  _offline = value;
  subscribers.forEach((cb) => cb());
}

export function subscribeOffline(cb: () => void): () => void {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}

/** React hook: re-renders when the offline flag flips. */
export function useOffline(): boolean {
  return useSyncExternalStore(subscribeOffline, getOffline, () => false);
}

/** Read-only when offline. A single chokepoint so the shared read-only mode
 *  (read-only profile sharing, future) can OR into the same flag later. */
export function useReadOnly(): boolean {
  return useOffline();
}
