/** Zone (px depuis le bord gauche) où un swipe-back peut démarrer. */
export const EDGE_PX = 28;
/** Distance horizontale minimale (px) pour valider un retour. */
export const BACK_THRESHOLD_PX = 70;

/** Vrai si un toucher démarré près du bord gauche (`startX <= EDGE_PX`) a
 *  glissé vers la droite d'au moins `BACK_THRESHOLD_PX` (`deltaX`). Pur/testable. */
export function isBackSwipe(startX: number, deltaX: number): boolean {
  return startX <= EDGE_PX && deltaX >= BACK_THRESHOLD_PX;
}
