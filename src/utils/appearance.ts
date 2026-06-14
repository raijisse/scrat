export type Font = "space-grotesk" | "inter" | "manrope" | "dm-sans" | "ibm-plex-sans";
export type UiScale = "compact" | "normal" | "grand";

export const FONT_KEY = "scrat-font";
export const SCALE_KEY = "scrat-ui-scale";

export const FONT_STACKS: Record<Font, string> = {
  "space-grotesk": "'Space Grotesk', sans-serif",
  inter: "'Inter', sans-serif",
  manrope: "'Manrope', sans-serif",
  "dm-sans": "'DM Sans', sans-serif",
  "ibm-plex-sans": "'IBM Plex Sans', sans-serif",
};

export const FONT_LABELS: Record<Font, string> = {
  "space-grotesk": "Space Grotesk",
  inter: "Inter",
  manrope: "Manrope",
  "dm-sans": "DM Sans",
  "ibm-plex-sans": "IBM Plex Sans",
};

export const SCALE_VALUES: Record<UiScale, number> = { compact: 0.92, normal: 1, grand: 1.1 };
export const SCALE_LABELS: Record<UiScale, string> = { compact: "Compact", normal: "Normal", grand: "Grand" };

const FONTS = Object.keys(FONT_STACKS) as Font[];
const SCALES = Object.keys(SCALE_VALUES) as UiScale[];

export function getStoredFont(): Font {
  if (typeof localStorage === "undefined") return "space-grotesk";
  const raw = localStorage.getItem(FONT_KEY);
  return FONTS.includes(raw as Font) ? (raw as Font) : "space-grotesk";
}
export function setStoredFont(font: Font): void {
  localStorage.setItem(FONT_KEY, font);
}
export function applyFont(font: Font): void {
  document.documentElement.style.setProperty("--font-family", FONT_STACKS[font]);
}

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
