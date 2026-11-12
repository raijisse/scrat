import type { KeyboardEvent } from "react";

/**
 * Entrée dans un formulaire de saisie (onKeyDown du <form>) : dans un champ
 * qui n'est pas le dernier, passe au suivant — la touche du clavier y dit
 * « Suivant » (enterKeyHint) ; seul le dernier champ (« OK ») enregistre. Une
 * touche maintenue (répétée) n'enregistre rien. Revue du 12/11/2026 :
 * « Suivant » enregistrait un restant dû que l'on n'avait jamais regardé.
 */
export function enterToNextField(e: KeyboardEvent<HTMLFormElement>): void {
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  const target = e.target;
  if (!(target instanceof HTMLInputElement)) return;
  const fields = [...e.currentTarget.querySelectorAll("input")].filter(
    (el) => !el.disabled && !el.readOnly && !el.hidden && el.type !== "hidden",
  );
  const i = fields.indexOf(target);
  if (i < 0 || i === fields.length - 1) return;
  e.preventDefault();
  const next = fields[i + 1];
  next.focus();
  try {
    next.select();
  } catch {
    // Champ sans sélection (date) : le focus suffit.
  }
}
