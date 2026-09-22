import type { ReactNode } from "react";

/**
 * Icônes d'action.
 *
 * Elles remplacent les glyphes texte qui en tenaient lieu — ✕ ✎ ✓ ☀ ⌕ ↻ ◆ —
 * répartis sur une vingtaine d'endroits. Un glyphe texte hérite de la police
 * courante, de sa chasse et de son rendu : il ne s'aligne sur rien, sa taille
 * optique varie d'un composant à l'autre, et c'est précisément ce qui se lit
 * comme « pas fini ».
 *
 * Même grammaire que NavIcon — viewBox 24, trait de 1.7, jonctions arrondies,
 * `currentColor` — pour que les deux jeux cohabitent sans se voir.
 * NavIcon garde la navigation : ses formes à facettes reprennent la géométrie
 * du logo et n'ont pas à être remplacées.
 */

export type IconName =
  | "close"
  | "edit"
  | "check"
  | "search"
  | "refresh"
  | "plus"
  | "minus"
  | "eye"
  | "eye-off"
  | "sun"
  | "moon"
  | "chevron-down"
  | "chevron-right"
  | "arrow-left"
  | "trash"
  | "alert";

interface Props {
  name: IconName;
  /** En px. Par défaut 16 — la taille d'un bouton d'action en ligne. */
  size?: number;
  className?: string;
}

export function Icon({ name, size = 16, className }: Props) {
  return (
    <svg
      className={className ? `icon ${className}` : "icon"}
      /* Point d'accroche pour les tests : une icône n'a pas de contenu textuel,
         donc sans lui on ne peut affirmer QUELLE icône est rendue. */
      data-icon={name}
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
      {SHAPES[name]}
    </svg>
  );
}

const SHAPES: Record<IconName, ReactNode> = {
  close: <path d="M6 6 L18 18 M18 6 L6 18" />,
  edit: (
    <>
      <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17Z" />
      <path d="M14.5 7.5 L17 10" />
    </>
  ),
  check: <path d="M5 12.5 L9.5 17 L19 7" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16 L20.5 20.5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20 4v4.5h-4.5" />
    </>
  ),
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  minus: <path d="M5.5 12h13" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  "eye-off": (
    <>
      <path d="M4 5 L20 19" />
      <path d="M9.6 6A10.6 10.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8" />
      <path d="M6.2 8.3A17.3 17.3 0 0 0 2.5 12S6 18.5 12 18.5a10 10 0 0 0 3.1-.5" />
      <path d="M10.2 10.3a2.6 2.6 0 0 0 3.5 3.6" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z" />,
  "chevron-down": <path d="M6 9.5 L12 15.5 L18 9.5" />,
  "chevron-right": <path d="M9.5 6 L15.5 12 L9.5 18" />,
  "arrow-left": (
    <>
      <path d="M19 12H5.5" />
      <path d="M11 5.5 L4.5 12 L11 18.5" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7" />
      <path d="M6.5 7l.8 12.1A1.5 1.5 0 0 0 8.8 20.5h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4 L21.5 20.5 H2.5 Z" />
      <path d="M12 10v4" />
      <circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
};
