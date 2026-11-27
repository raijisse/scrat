/* Réglages d'apparence propres à l'appareil (localStorage).
   Pas de choix de police libre : le sélecteur d'avant posait une police jamais
   chargée et faisait retomber tout le texte sur Helvetica ; l'ancienne clé
   `scrat-font` est simplement ignorée. Les polices viennent du STYLE, un jeu
   fermé de trois, toutes auto-hébergées. */
export type UiScale = "compact" | "normal" | "grand";

export const SCALE_KEY = "scrat-ui-scale";

export const SCALE_VALUES: Record<UiScale, number> = { compact: 0.92, normal: 1, grand: 1.1 };
export const SCALE_LABELS: Record<UiScale, string> = { compact: "Compact", normal: "Normal", grand: "Grand" };

const SCALES = Object.keys(SCALE_VALUES) as UiScale[];

export function getStoredScale(): UiScale {
  if (typeof localStorage === "undefined") return "normal";
  const raw = localStorage.getItem(SCALE_KEY);
  return SCALES.includes(raw as UiScale) ? (raw as UiScale) : "normal";
}
export function setStoredScale(scale: UiScale): void {
  localStorage.setItem(SCALE_KEY, scale);
}
/**
 * Taille de l'interface : un zoom sur <body>, et non sur #root. Feuilles,
 * bulles d'info et bottom-sheets sont portées dans <body> : sous #root, elles
 * restaient à 100 % (en « Grand », bouton de page 44 px, champ de feuille 40).
 *
 * Le facteur est aussi exposé en --ui-zoom sur <html> : sous un zoom, 100dvh et
 * 100vw sont zoomés eux aussi (110 % de l'écran en « Grand », Chrome comme
 * WebKit). Une hauteur d'écran s'écrit donc calc(100dvh / var(--ui-zoom)).
 */
export function applyScale(scale: UiScale): void {
  const z = String(SCALE_VALUES[scale]);
  document.getElementById("root")?.style.removeProperty("zoom");
  document.body.style.setProperty("zoom", z);
  document.documentElement.style.setProperty("--ui-zoom", z);
}

/** Zoom d'interface appliqué. Divise une mesure d'écran (getBoundingClientRect,
 *  innerHeight) pour obtenir des px CSS d'un élément posé sous <body>. */
export function uiZoom(): number {
  const z = parseFloat(document.documentElement.style.getPropertyValue("--ui-zoom"));
  return z > 0 ? z : 1;
}

/* Style : un axe à part du thème clair/sombre. Un attribut `data-style` sur
   <html> change les variables de police, de taille et de surface (styles.css) ;
   aucun composant ne sait quel style est actif.
   - Classique : Instrument Sans pour le texte, Martian Mono pour les chiffres.
   - Épuré : tout en Instrument Sans.
   - Journal : tout en Instrument Serif, filets au lieu de cartes. */
export type UiStyle = "classique" | "epure" | "journal";

export const STYLE_KEY = "scrat-style";
export const STYLE_ORDER: UiStyle[] = ["classique", "epure", "journal"];
export const STYLE_LABELS: Record<UiStyle, string> = { classique: "Classique", epure: "Épuré", journal: "Journal" };

export function getStoredStyle(): UiStyle {
  let raw: string | null = null;
  try { raw = localStorage.getItem(STYLE_KEY); } catch { return "classique"; }
  return STYLE_ORDER.includes(raw as UiStyle) ? (raw as UiStyle) : "classique";
}
export function setStoredStyle(style: UiStyle): void {
  try { localStorage.setItem(STYLE_KEY, style); } catch { /* stockage indisponible */ }
}
export function applyStyle(style: UiStyle): void {
  document.documentElement.setAttribute("data-style", style);
}
