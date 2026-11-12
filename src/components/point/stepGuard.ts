/**
 * Garde-fou du point : un geste qui arrive moins de STEP_GUARD_MS après
 * l'apparition d'une étape vient du geste d'avant (double tap sur
 * « Commencer » ou « Enregistrer », Entrée deux fois) et visait l'écran
 * précédent : il n'enregistre rien. Revue du 12/11/2026 : une étape jamais
 * affichée était enregistrée.
 */
export const STEP_GUARD_MS = 500;

/** Horloge du garde-fou ; un test la remplace pour simuler le temps qui passe. */
export const stepClock = { now: (): number => performance.now() };
