import type { KeyboardEvent } from "react";

/** Cases et boutons radio : Entrée n'y saisit rien, ils ne sont pas une étape. */
const NOT_A_STEP = new Set(["checkbox", "radio", "button", "submit", "reset", "file", "range", "color", "hidden", "image"]);

/**
 * Entrée dans un formulaire de saisie (onKeyDown du <form>) : dans un champ
 * qui n'est pas le dernier, passe au suivant — la touche du clavier y dit
 * « Suivant » (enterKeyHint) ; seul le dernier champ (« OK ») enregistre. Une
 * touche maintenue (répétée) n'enregistre rien. Revue du 12/11/2026 :
 * « Suivant » enregistrait un restant dû que l'on n'avait jamais regardé.
 * Les listes (<select>) sont des étapes ; les cases à cocher n'en sont pas.
 */
export function enterToNextField(e: KeyboardEvent<HTMLFormElement>): void {
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  const target = e.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  const fields = [...e.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].filter(
    (el) => !el.disabled && !el.hidden && !(el instanceof HTMLInputElement && (el.readOnly || NOT_A_STEP.has(el.type))),
  );
  const i = fields.indexOf(target);
  if (i < 0) return;
  if (i === fields.length - 1) {
    // Une liste ne soumet pas d'elle-même : dernier champ, elle enregistre.
    if (target instanceof HTMLSelectElement) {
      e.preventDefault();
      e.currentTarget.requestSubmit();
    }
    return;
  }
  e.preventDefault();
  const next = fields[i + 1];
  next.focus();
  if (next instanceof HTMLInputElement) {
    try {
      next.select();
    } catch {
      // Champ sans sélection (date) : le focus suffit.
    }
  }
}
