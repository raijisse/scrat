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
