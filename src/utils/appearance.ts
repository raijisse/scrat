/* Réglages d'apparence propres à l'appareil (localStorage).
   Plus de choix de police : la charte « Nuit Instrument » fixe Instrument Sans +
   Martian Mono, auto-hébergées. Le sélecteur posait une police jamais chargée et
   faisait retomber tout le texte sur Helvetica ; l'ancienne clé `scrat-font`
   est simplement ignorée. */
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
export function applyScale(scale: UiScale): void {
  const root = document.getElementById("root");
  if (root) root.style.setProperty("zoom", String(SCALE_VALUES[scale]));
}
