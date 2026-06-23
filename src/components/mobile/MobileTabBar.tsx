import { NavLink } from "react-router-dom";
import { MOBILE_TABS } from "./nav";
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
          <span className="mobile-tab-icon" aria-hidden="true">{t.icon}</span>
          <span className="mobile-tab-label">{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
