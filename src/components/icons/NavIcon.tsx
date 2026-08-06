import { useId } from "react";
import type { ReactNode } from "react";

export type NavIconName =
  | "home"
  | "invest"
  | "livrets"
  | "crypto"
  | "immo"
  | "objectifs"
  | "point"
  | "settings";

interface Props {
  name: NavIconName;
  size?: number;
  /** `gradient` : dégradé violet du logo (barre du bas — état piloté en CSS : grayscale
   *  inactif, halo actif). `current` : suit `currentColor` (rail desktop, où l'onglet actif
   *  est une pastille violette pleine → l'icône doit passer en blanc via la couleur du texte). */
  tone?: "gradient" | "current";
}

/** Icônes de navigation facettées (grammaire du mark : géométrie angulaire, dégradé
 *  violet du logo). Auto-suffisant : chaque instance embarque son dégradé avec un id
 *  unique (useId). L'état actif/inactif est piloté 100 % en CSS par le parent
 *  (.mobile-tab-active / .sidebar-item-active). */
export function NavIcon({ name, size = 25, tone = "gradient" }: Props) {
  const gid = "navgrad-" + useId().replace(/:/g, "");
  const useGrad = tone === "gradient";
  const g = useGrad ? `url(#${gid})` : "currentColor";
  return (
    <svg
      className="nav-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={g}
      strokeWidth={1.7}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      {useGrad && (
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#a78bfa" />
            <stop offset="0.5" stopColor="#8b5cf6" />
            <stop offset="1" stopColor="#6d28d9" />
          </linearGradient>
        </defs>
      )}
      {SHAPES[name](g)}
    </svg>
  );
}

/** Chaque icône : traits en `stroke` hérité du <svg>, accents « facette » pleins en `fill={g}`. */
const SHAPES: Record<NavIconName, (g: string) => ReactNode> = {
  home: () => (
    <>
      <path d="M3.5 11 L12 4 L20.5 11" />
      <path d="M6 11 V20 H18 V11" />
      <path d="M12 4 L12 11" />
      <path d="M10.5 20 V15 H13.5 V20" />
    </>
  ),
  invest: (g) => (
    <>
      <path d="M3 16 L9 10 L13 13 L20.5 5.5" />
      <path d="M20.5 5.5 L15 5.5 L20.5 11 Z" fill={g} stroke={g} />
    </>
  ),
  livrets: (g) => (
    <>
      <path d="M12 3.5 L19.5 7.5 L12 11.5 L4.5 7.5 Z" fill={g} stroke={g} />
      <path d="M4.5 10.5 L12 14.5 L19.5 10.5" />
      <path d="M4.5 13.5 L12 17.5 L19.5 13.5" />
    </>
  ),
  crypto: (g) => (
    <>
      <path d="M7 3.5 L7 20.5" />
      <path d="M7 3.5 L13 3.5 L17 7.2 L13 10.5 L7 10.5" />
      <path d="M7 10.5 L15 10.5 L19.5 15 L14.5 20.5 L7 20.5" />
      <path d="M10 1.3 L10 4" />
      <path d="M10 20 L10 22.7" />
      <path d="M13 10.5 L16.5 10.5 L14.5 12.7 Z" fill={g} stroke={g} />
    </>
  ),
  immo: (g) => (
    <>
      <circle cx="7.5" cy="15.5" r="5" />
      <path d="M20.5 2.5 L11.2 11.8" />
      <path d="M15.3 7.7 L18.3 10.7 L21.5 7.5 L18.5 4.5" />
      <circle cx="7.5" cy="15.5" r="1" fill={g} stroke={g} />
    </>
  ),
  objectifs: (g) => (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1.4" fill={g} stroke={g} />
    </>
  ),
  point: () => (
    <>
      <path d="M12 3 L20 7.5 V16.5 L12 21 L4 16.5 V7.5 Z" />
      <path d="M8.5 12 L11 14.5 L15.5 8.5" />
    </>
  ),
  settings: () => (
    <>
      <path d="M20.96 9.93 L20.96 14.07 L18.33 13.46 L17.51 15.44 L19.80 16.88 L16.88 19.80 L15.44 17.51 L13.46 18.33 L14.07 20.96 L9.93 20.96 L10.54 18.33 L8.56 17.51 L7.12 19.80 L4.20 16.88 L6.49 15.44 L5.67 13.46 L3.04 14.07 L3.04 9.93 L5.67 10.54 L6.49 8.56 L4.20 7.12 L7.12 4.20 L8.56 6.49 L10.54 5.67 L9.93 3.04 L14.07 3.04 L13.46 5.67 L15.44 6.49 L16.88 4.20 L19.80 7.12 L17.51 8.56 L18.33 10.54 Z" />
      <circle cx="12" cy="12" r="2.7" />
    </>
  ),
};
