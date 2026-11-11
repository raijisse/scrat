import { useSyncExternalStore } from "react";

/**
 * Platform detection — shared across main.tsx and components.
 * Import this instead of re-detecting `__TAURI_INTERNALS__` in multiple places.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const isTauri = !!(window as any).__TAURI_INTERNALS__;

/** Pure, testable iOS detection. iOS only matters INSIDE Tauri: the web app
 *  (mobile Safari) keeps its same-origin path regardless of UA. The Tauri iOS
 *  WKWebView reports an "iPhone/iPad/iPod" UA; macOS desktop Tauri reports
 *  "Macintosh". */
export function detectIOS(userAgent: string, tauri: boolean): boolean {
  return tauri && /iPhone|iPad|iPod/i.test(userAgent);
}

/** True when running as the Tauri iOS app (→ thin-client remote path). */
export const isIOS = detectIOS(navigator.userAgent, isTauri);

/** Téléphone = viewport de moins de 600 px (spec §1) : barre d'onglets et
 *  en-tête compact au lieu de la sidebar. Une largeur, pas un appareil : isIOS
 *  reste réservé au transport (thin-client Tauri), un iPhone dans Safari et une
 *  fenêtre étroite sur Mac ont le même shell. */
export const PHONE_QUERY = "(max-width: 599px)";

function subscribePhone(cb: () => void): () => void {
  const mq = window.matchMedia?.(PHONE_QUERY);
  mq?.addEventListener?.("change", cb);
  return () => mq?.removeEventListener?.("change", cb);
}

const readPhone = () => window.matchMedia?.(PHONE_QUERY).matches ?? false;

export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhone, readPhone, () => false);
}
