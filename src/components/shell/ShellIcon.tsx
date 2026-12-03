import type { ReactNode } from "react";

/** Icônes du shell, tracés de la maquette Premium (trait 1,7, bouts ronds,
 *  `currentColor`) : la couleur vient du parent, active ou non. */
export type ShellIconName =
  | "home" | "layers" | "point" | "fiscal" | "target" | "settings"
  | "search" | "eye" | "eye-off" | "chevron-down" | "check" | "users"
  | "plus" | "sun" | "moon" | "auto" | "close" | "calendar" | "market" | "more";

const PATHS: Record<ShellIconName, ReactNode> = {
  home: <><path d="M3.5 11 L12 4 L20.5 11" /><path d="M6 10 V20 H18 V10" /><path d="M10.5 20 V15 H13.5 V20" /></>,
  layers: (
    <>
      <path d="M12 3.5 L19.5 7.5 L12 11.5 L4.5 7.5 Z" fill="currentColor" fillOpacity=".18" />
      <path d="M4.5 11.5 L12 15.5 L19.5 11.5" /><path d="M4.5 15.5 L12 19.5 L19.5 15.5" />
    </>
  ),
  point: <><path d="M12 3 L20 7.5 V16.5 L12 21 L4 16.5 V7.5 Z" /><path d="M8.5 12 L11 14.5 L15.5 8.8" /></>,
  fiscal: (
    <>
      <path d="M6 3.5h8.5L18.5 7.5V20.5H6z" /><path d="M14.5 3.5V7.5h4" /><path d="M9.2 16.5l5.6-6" />
      <circle cx="9.8" cy="11" r="1.1" /><circle cx="14.2" cy="16" r="1.1" />
    </>
  ),
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /></>,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4.9a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.4A7.5 7.5 0 0 0 7 6.4l-2.4-.9-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-.9a7.5 7.5 0 0 0 2.6 1.5l.4 2.4h4l.4-2.4a7.5 7.5 0 0 0 2.6-1.5l2.4.9 2-3.4z" />
    </>
  ),
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>,
  eye: <><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  "eye-off": (
    <>
      <path d="M10 5.7a9.6 9.6 0 0 1 2-.2c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.4 3.2M6.4 7.3C3.9 9 2.5 12 2.5 12s3.5 6.5 9.5 6.5a9.4 9.4 0 0 0 4.7-1.3" />
      <path d="M9.9 9.9a2.8 2.8 0 0 0 4 4" /><path d="M3.5 3.5l17 17" />
    </>
  ),
  "chevron-down": <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.5" /><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
      <path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6M17.5 14.8c2 .7 3.5 2.4 4 5.2" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  sun: <><circle cx="12" cy="12" r="3.8" /><path d="M12 2.8v2.2M12 19v2.2M2.8 12h2.2M19 12h2.2M5.5 5.5l1.5 1.5M17 17l1.5 1.5M5.5 18.5L7 17M17 7l1.5-1.5" /></>,
  moon: <path d="M19.5 14.5A7.8 7.8 0 1 1 9.5 4.5a6.3 6.3 0 0 0 10 10z" />,
  // Thème « Auto » : un disque mi-plein, le pictogramme d'usage du réglage système.
  auto: <><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  // Marchés : deux chandeliers.
  market: (
    <>
      <path d="M8 3.5v3M8 16.5v4M16 5.5v3.5M16 15v3.5" />
      <rect x="5.5" y="6.5" width="5" height="10" rx="1" fill="currentColor" fillOpacity=".18" />
      <rect x="13.5" y="9" width="5" height="6" rx="1" />
    </>
  ),
  more: <><circle cx="5.5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="18.5" cy="12" r="1.6" fill="currentColor" /></>,
};

export function ShellIcon({ name, size = 20, className }: { name: ShellIconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `shell-ic ${className}` : "shell-ic"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** Marque Scrat (triangle facetté), dégradé du logo. */
export function ScratMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="6 6 84 84" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="shell-mark-grad" gradientUnits="userSpaceOnUse" x1="23" y1="23" x2="73" y2="73">
          <stop offset="0" stopColor="#a78bfa" />
          <stop offset=".5" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#6d28d9" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#shell-mark-grad)" strokeLinejoin="round">
        <path d="M48 26 L70 70 L26 70 Z" strokeWidth="6.5" />
        <path d="M48 41 L61 67 L35 67 Z" strokeWidth="6" />
      </g>
      <path d="M48 54 L55 65 L41 65 Z" fill="url(#shell-mark-grad)" stroke="url(#shell-mark-grad)" strokeWidth="4" strokeLinejoin="round" />
    </svg>
  );
}
