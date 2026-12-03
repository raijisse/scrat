import { useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Sheet } from "../ui";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { useIsReader } from "../../utils/access";
import "./TabBar.css";

interface Tab {
  to: string;
  label: string;
  icon: ShellIconName;
  end?: boolean;
}

/** Les destinations du téléphone, autour de « Point » au centre ; « Plus »
 *  ferme la barre. Réglages n'y est pas : il vit dans la feuille du périmètre
 *  (pilule en haut à gauche). */
export const PHONE_TABS: Tab[] = [
  { to: "/", label: "Accueil", icon: "home", end: true },
  { to: "/patrimoine", label: "Patrimoine", icon: "layers" },
  { to: "/point", label: "Point", icon: "point" },
  { to: "/objectifs", label: "Objectifs", icon: "target" },
];

/** Ce que « Plus » ouvre, dans l'ordre de la barre latérale. */
export const MORE_LINKS: Tab[] = [
  { to: "/marches", label: "Marchés", icon: "market" },
  { to: "/fiscalite", label: "Fiscalité & foyer", icon: "fiscal" },
  { to: "/abonnements", label: "Abonnements", icon: "calendar" },
];

/** Barre d'onglets fixe (< 600 px). « Point » est le bouton central en
 *  accent, avec le nombre d'éléments à mettre à jour. */
export function TabBar({ pointCount, dueCount = 0 }: { pointCount: number; dueCount?: number }) {
  // Lien de partage : rien à saisir, pas d'onglet « Point ».
  const reader = useIsReader();
  const tabs = reader ? PHONE_TABS.filter((t) => t.to !== "/point") : PHONE_TABS;
  const { pathname } = useLocation();
  const [more, setMore] = useState(false);
  const moreOn = MORE_LINKS.some((l) => pathname === l.to || pathname.startsWith(`${l.to}/`));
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
      <button type="button" className={`tab${moreOn ? " tab-on" : ""}`} onClick={() => setMore(true)} aria-haspopup="dialog" data-tour="tab-more">
        <span className="tab-ic">
          <ShellIcon name="more" size={24} />
        </span>
        <span className="tab-label">Plus</span>
      </button>
      {more && (
        <Sheet open onClose={() => setMore(false)} title="Plus">
          <ul className="tab-more">
            {MORE_LINKS.map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="tab-more-link" onClick={() => setMore(false)}>
                  <ShellIcon name={l.icon} size={22} />
                  <span>{l.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </nav>
  );
}
