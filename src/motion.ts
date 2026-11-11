/**
 * Système de motion — source de vérité côté JS.
 *
 * Les mêmes valeurs existent en CSS dans `src/styles.css` (--d-fast, --d-ui,
 * --d-route, --stagger, --ease). Deux sources, donc un risque de dérive : le
 * test `src/__tests__/motion.tokens.test.ts` lit styles.css et échoue si les
 * deux ne disent plus la même chose.
 *
 * La règle qui a produit ces trois durées est la fréquence : plus une animation
 * joue souvent, plus elle doit être courte.
 */

/** Micro-interaction : hover, focus, bascule % / €. */
export const FAST_MS = 120;
/** Interface : modale, bottom-sheet, panneau d'édition. */
export const UI_MS = 220;
/** Route : section → détail d'un compte, changement de section. */
export const ROUTE_MS = 380;
/** Décalage entre deux lignes d'une même liste. */
export const STAGGER_MS = 40;

/** La courbe unique de l'app. Départ franc, arrivée amortie. */
export const EASE: [number, number, number, number] = [0.2, 0, 0, 1];

const secs = (ms: number) => ms / 1000;

export const fastTransition = { duration: secs(FAST_MS), ease: EASE };
export const uiTransition = { duration: secs(UI_MS), ease: EASE };
export const routeTransition = { duration: secs(ROUTE_MS), ease: EASE };

/**
 * Au-delà de cinq lignes, la cascade cesse d'être lisible et devient une
 * attente : la dernière ligne arriverait après tout le monde sans rien
 * apprendre à personne. On plafonne le décalage.
 */
export const STAGGER_MAX_ITEMS = 5;

/** Délai d'entrée de la n-ième ligne d'une liste, en secondes. */
export function staggerDelay(index: number): number {
  return secs(Math.min(index, STAGGER_MAX_ITEMS - 1) * STAGGER_MS);
}

/**
 * Profondeur d'une route, qui donne le SENS de la transition : on entre par la
 * droite quand on descend dans la hiérarchie, par la gauche quand on remonte.
 * C'est ce qui rend la pile de navigation lisible.
 *
 *   0  le dashboard
 *   1  une section (investissements, livrets, crypto, immobilier, objectifs, …)
 *   2  le détail d'un compte
 */
export function routeDepth(pathname: string): number {
  if (pathname === "/") return 0;
  if (pathname.startsWith("/comptes/") || pathname.startsWith("/patrimoine/")) return 2;
  return 1;
}

/** layoutId de l'élément partagé qui relie une ligne de compte à son détail. */
export function accountTitleLayoutId(accountId: string): string {
  return `account-title-${accountId}`;
}
