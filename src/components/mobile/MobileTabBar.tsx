import { NavLink } from "react-router-dom";
import { MOBILE_TABS } from "./nav";
import { NavIcon } from "../icons/NavIcon";
import "./MobileTabBar.css";

/** Barre d'onglets fixe en bas (iOS). Onglet actif en accent violet. */
export function MobileTabBar() {
  return (
    <nav className="mobile-tabbar" aria-label="Navigation principale">
      {MOBILE_TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) => `mobile-tab${isActive ? " mobile-tab-active" : ""}`}
        >
          <NavIcon name={t.icon} size={25} />
          <span className="mobile-tab-label">{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
