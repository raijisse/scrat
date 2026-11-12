import { NavLink } from "react-router-dom";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { useIsReader } from "../../utils/access";
import "./TabBar.css";

interface Tab {
  to: string;
  label: string;
  icon: ShellIconName;
  end?: boolean;
}

/** Les cinq destinations du téléphone. Réglages n'y est pas : il vit dans la
 *  feuille du périmètre (pilule en haut à gauche). */
export const PHONE_TABS: Tab[] = [
  { to: "/", label: "Accueil", icon: "home", end: true },
  { to: "/patrimoine", label: "Patrimoine", icon: "layers" },
  { to: "/point", label: "Point", icon: "point" },
  { to: "/fiscalite", label: "Fiscalité", icon: "fiscal" },
  { to: "/objectifs", label: "Objectifs", icon: "target" },
];

/** Barre d'onglets fixe (< 600 px). « Point » est le bouton central en
 *  accent, avec le nombre d'éléments à mettre à jour. */
export function TabBar({ pointCount, dueCount = 0 }: { pointCount: number; dueCount?: number }) {
  // Lien de partage : rien à saisir, pas d'onglet « Point ».
  const reader = useIsReader();
  const tabs = reader ? PHONE_TABS.filter((t) => t.to !== "/point") : PHONE_TABS;
  return (
    <nav className={reader ? "tabbar tabbar--reader" : "tabbar"} aria-label="Navigation principale">
      {tabs.map((t) =>
        t.to === "/point" ? (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) => `tab tab-point${isActive ? " tab-on" : ""}`}
            aria-label={pointCount > 0 ? `Faire le point, ${pointCount} à mettre à jour` : "Faire le point"}
          >
            <span className="tab-fab">
              <ShellIcon name="point" size={26} />
              {pointCount > 0 && <b className="tab-fab-badge" aria-hidden="true">{pointCount}</b>}
            </span>
            <span className="tab-label" aria-hidden="true">{t.label}</span>
          </NavLink>
        ) : (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            aria-label={t.to === "/" && dueCount > 0 ? `${t.label}, ${dueCount} à confirmer` : undefined}
            className={({ isActive }) => `tab${isActive ? " tab-on" : ""}`}
          >
            <span className="tab-ic">
              <ShellIcon name={t.icon} size={24} />
              {t.to === "/" && dueCount > 0 && <b className="tab-count" aria-hidden="true">{dueCount}</b>}
            </span>
            <span className="tab-label">{t.label}</span>
          </NavLink>
        ),
      )}
    </nav>
  );
}
