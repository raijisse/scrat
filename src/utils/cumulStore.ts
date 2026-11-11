import { setAppliedScope } from "./scopeStore";

/**
 * @deprecated Le cumul par ⌘-clic n'existe plus : la vue fusionnée est le
 * périmètre « foyer » (src/ScopeContext.tsx, src/utils/scopeStore.ts).
 * Ne reste que pour les tests des anciennes pages (Livrets, Crypto,
 * Immobilier…) qui simulent une vue fusionnée ; à supprimer avec elles.
 */
export function setExtraProfiles(ids: string[]): void {
  setAppliedScope(ids.length > 0 ? { kind: "foyer", householdId: "" } : null);
}
