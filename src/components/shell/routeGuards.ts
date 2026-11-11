import { splitScopedId, type Scope } from "../../ScopeContext";
import { accountPath } from "./routes";

export type AccountRouteDecision =
  /** Données pas encore là : ni rendu ni redirection (lien profond, ux-m00). */
  | { kind: "wait" }
  | { kind: "show" }
  /** Même compte, écrit pour l'autre périmètre (préfixé ↔ brut). */
  | { kind: "redirect"; to: string }
  /** Compte d'un profil qu'on ne peut pas ouvrir dans ce périmètre. */
  | { kind: "choose-profile"; profileId: string };

/**
 * Que faire de /patrimoine/:accountId ? Un lien survit à un changement de
 * périmètre : /patrimoine/camille:pea ouvert en vue Camille devient
 * /patrimoine/pea, et /patrimoine/pea ouvert en foyer devient
 * /patrimoine/<profil courant>:pea. Tant que les données n'ont jamais été
 * chargées, une liste vide ne prouve pas que le compte n'existe pas.
 *
 * `foyerReady` : la fiche sait-elle s'afficher en foyer ? Faux pour la fiche
 * historique (écritures sans garde) → on propose d'ouvrir le profil.
 */
export function decideAccountRoute(
  id: string,
  ctx: { everLoaded: boolean; accountIds: string[]; scope: Scope; memberIds: string[]; currentProfile: string; foyerReady: boolean },
): AccountRouteDecision {
  if (!ctx.everLoaded) return { kind: "wait" };
  const has = (x: string) => ctx.accountIds.includes(x);
  const split = splitScopedId(id);

  if (ctx.scope.kind === "foyer") {
    if (has(id)) {
      return ctx.foyerReady || !split ? { kind: "show" } : { kind: "choose-profile", profileId: split.profileId };
    }
    if (!split) {
      const order = [ctx.currentProfile, ...ctx.memberIds.filter((m) => m !== ctx.currentProfile)];
      const owner = order.find((m) => has(`${m}:${id}`));
      if (owner) return { kind: "redirect", to: accountPath(`${owner}:${id}`) };
    }
    return { kind: "show" };
  }

  if (split && !has(id)) {
    if (split.profileId === ctx.scope.id && has(split.localId)) return { kind: "redirect", to: accountPath(split.localId) };
    if (split.profileId !== ctx.scope.id) return { kind: "choose-profile", profileId: split.profileId };
  }
  return { kind: "show" };
}
