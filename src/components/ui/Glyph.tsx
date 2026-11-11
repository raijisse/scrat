import type { ReactNode } from "react";

/**
 * Icônes de la refonte (maquette « premium ») : viewBox 24, trait 1.7,
 * jonctions arrondies, currentColor — même grammaire que icons/Icon.tsx, dont
 * ce jeu est le sur-ensemble pour les nouvelles pages (navigation, enveloppes,
 * opérations, alertes). Décoratives par défaut (aria-hidden).
 */
export type GlyphName =
  | "home" | "layers" | "fisc" | "target" | "point" | "gear" | "search" | "eye" | "eye-off"
  | "down" | "up" | "right" | "left" | "plus" | "minus" | "arrow" | "alert" | "clock"
  | "checkc" | "check" | "info" | "sun" | "moon" | "trend" | "shield" | "sunset" | "btc"
  | "house" | "pencil" | "more" | "x" | "cal" | "lock" | "users" | "in" | "out" | "cart"
  | "coin" | "back" | "spark" | "refresh" | "percent" | "download" | "upload" | "filter";

const P: Record<GlyphName, ReactNode> = {
  home: <><path d="M3.5 11 L12 4 L20.5 11" /><path d="M6 10 V20 H18 V10" /><path d="M10.5 20 V15 H13.5 V20" /></>,
  layers: <><path d="M12 3.5 L19.5 7.5 L12 11.5 L4.5 7.5 Z" fill="currentColor" fillOpacity=".18" /><path d="M4.5 11.5 L12 15.5 L19.5 11.5" /><path d="M4.5 15.5 L12 19.5 L19.5 15.5" /></>,
  fisc: <><path d="M6 3.5h8.5L18.5 7.5V20.5H6z" /><path d="M14.5 3.5V7.5h4" /><path d="M9.2 16.5l5.6-6" /><circle cx="9.8" cy="11" r="1.1" /><circle cx="14.2" cy="16" r="1.1" /></>,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /></>,
  point: <><path d="M12 3 L20 7.5 V16.5 L12 21 L4 16.5 V7.5 Z" /><path d="M8.5 12 L11 14.5 L15.5 8.8" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4.9a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.4A7.5 7.5 0 0 0 7 6.4l-2.4-.9-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-.9a7.5 7.5 0 0 0 2.6 1.5l.4 2.4h4l.4-2.4a7.5 7.5 0 0 0 2.6-1.5l2.4.9 2-3.4z" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>,
  eye: <><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  "eye-off": <><path d="M4 4l16 16" /><path d="M9.9 5.7A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.4 7.4A16.6 16.6 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.6 9.6 0 0 0 4.2-1" /></>,
  down: <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />,
  up: <path d="M6.5 14.5l5.5-5.5 5.5 5.5" />,
  right: <path d="M9.5 6l6 6-6 6" />,
  left: <path d="M14.5 6l-6 6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  alert: <><path d="M12 4 L21 19.5 H3 Z" /><path d="M12 10v4.2" /><circle cx="12" cy="16.9" r=".5" fill="currentColor" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  checkc: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 12.2l2.4 2.4 4.6-5" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5" /><circle cx="12" cy="7.9" r=".5" fill="currentColor" /></>,
  sun: <><circle cx="12" cy="12" r="3.8" /><path d="M12 2.8v2.2M12 19v2.2M2.8 12h2.2M19 12h2.2M5.5 5.5l1.5 1.5M17 17l1.5 1.5M5.5 18.5L7 17M17 7l1.5-1.5" /></>,
  moon: <path d="M19.5 14.5A7.8 7.8 0 1 1 9.5 4.5a6.3 6.3 0 0 0 10 10z" />,
  trend: <><path d="M3.5 16.5l6-6 4 4 7-7" /><path d="M15 7.5h5.5V13" /></>,
  shield: <><path d="M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6z" /><path d="M8.8 12l2.2 2.2 4.2-4.4" /></>,
  sunset: <><path d="M3 18.5h18" /><path d="M6.5 18.5a5.5 5.5 0 0 1 11 0" /><path d="M12 4.5v3.5M4.8 8.8l2.1 2.1M19.2 8.8l-2.1 2.1" /></>,
  btc: <><path d="M8 4.5v15" /><path d="M8 5h5.5a3.2 3.2 0 0 1 0 6.4H8" /><path d="M8 11.4h6.4a3.6 3.6 0 0 1 0 7.2H8" /><path d="M10.5 3v2M10.5 19v2" /></>,
  house: <><path d="M3.5 11.5L12 4.5l8.5 7" /><path d="M6 10v10h12V10" /><rect x="10" y="13.5" width="4" height="6.5" /></>,
  pencil: <><path d="M4.5 19.5l3.8-.9 11-11a2 2 0 0 0-2.9-2.9l-11 11z" /><path d="M14.5 6.5l3 3" /></>,
  more: <><circle cx="6" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18" cy="12" r="1.2" fill="currentColor" /></>,
  x: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  cal: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  users: <><circle cx="9" cy="8.5" r="3.5" /><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" /><path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6M17.5 14.8c2 .7 3.5 2.4 4 5.2" /></>,
  in: <><path d="M12 4.5v11M7 11l5 5 5-5" /><path d="M5 19.5h14" /></>,
  out: <><path d="M12 16V5M7 9.5l5-5 5 5" /><path d="M5 19.5h14" /></>,
  cart: <><path d="M3.5 4.5h2.2l2.2 10.5h10.6l1.9-7.5H7" /><circle cx="9.5" cy="19" r="1.3" /><circle cx="17" cy="19" r="1.3" /></>,
  coin: <><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9a3.3 3.3 0 1 0 0 6M8 11h5M8 13.2h5" /></>,
  back: <><path d="M9 5h11v14H9l-6-7z" /><path d="M12.5 9.5l5 5M17.5 9.5l-5 5" /></>,
  spark: <path d="M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8z" />,
  refresh: <><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4h-4" /></>,
  percent: <><path d="M18.5 5.5l-13 13" /><circle cx="7" cy="7" r="2.3" /><circle cx="17" cy="17" r="2.3" /></>,
  download: <><path d="M12 4v11M7 10.5l5 5 5-5" /><path d="M4.5 19.5h15" /></>,
  upload: <><path d="M12 15.5V4.5M7 9l5-5 5 5" /><path d="M4.5 19.5h15" /></>,
  filter: <path d="M4 5.5h16l-6.2 7.3V19l-3.6-1.8v-4.4z" />,
};

interface Props {
  name: GlyphName;
  /** En px (20 par défaut, la taille d'une icône de navigation). */
  size?: number;
  className?: string;
  /** Rend l'icône annoncée (sinon décorative). */
  title?: string;
}

export function Glyph({ name, size = 20, className, title }: Props) {
  return (
    <svg
      className={className ? `ui-glyph ${className}` : "ui-glyph"}
      data-glyph={name}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      aria-label={title}
      focusable="false"
    >
      {P[name]}
    </svg>
  );
}
