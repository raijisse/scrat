/**
 * Platform detection — shared across main.tsx and components.
 * Import this instead of re-detecting `__TAURI_INTERNALS__` in multiple places.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const isTauri = !!(window as any).__TAURI_INTERNALS__;
