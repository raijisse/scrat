import { NavLink } from "react-router-dom";
import { ThemeToggle } from "./ThemeToggle";
import { PrivacyToggle } from "./PrivacyToggle";
import type { Profile } from "../types";
import "./Sidebar.css";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: "◆", end: true },
  { to: "/comptes", label: "Comptes", icon: "▣" },
  { to: "/portfolio", label: "Portfolio", icon: "≡" },
  { to: "/patrimoine", label: "Patrimoine", icon: "⌂" },
  { to: "/badges", label: "Badges", icon: "★" },
];

interface Props {
  onAddClick: () => void;
  profiles: Profile[];
  currentProfile: string;
  onProfileSwitch: (id: string) => void;
  accountsCount?: number;
  onRefresh?: () => void;
  loading?: boolean;
  onSearchClick?: () => void;
}

export function Sidebar({ onAddClick, profiles, currentProfile, onProfileSwitch, accountsCount, onRefresh, loading, onSearchClick }: Props) {
  return (
    <aside id="sidebar" className="sidebar">
      <div className="sidebar-brand">
        <div className="sidebar-mark">▲</div>
        <span className="sidebar-brandname">SCRAT</span>
        {onSearchClick && (
          <button
            type="button"
            className="sidebar-loupe"
            onClick={onSearchClick}
            aria-label="Rechercher"
            title="Aller à… (⌘K)"
          >
            ⌕
          </button>
        )}
      </div>

      <nav className="sidebar-nav">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `sidebar-item${isActive ? " sidebar-item-active" : ""}`
            }
          >
            <span className="sidebar-icon">{item.icon}</span>
            <span className="sidebar-label">{item.label}</span>
            {item.label === "Comptes" && accountsCount != null && (
              <span className="sidebar-count">{accountsCount}</span>
            )}
          </NavLink>
        ))}
      </nav>

      {profiles.length > 1 && (
        <>
          <div className="sidebar-section-label">Profils</div>
          {profiles.map((p) => {
            const active = p.id === currentProfile;
            return (
              <button
                key={p.id}
                className={`sidebar-profile${active ? " sidebar-profile-active" : ""}`}
                onClick={() => onProfileSwitch(p.id)}
              >
                <span className="sidebar-avatar" style={{ background: active ? p.color : undefined }}>
                  {p.name[0]?.toUpperCase() ?? "?"}
                </span>
                <span>{p.name}</span>
              </button>
            );
          })}
        </>
      )}

      <div className="sidebar-foot">
        <button className="sidebar-add" onClick={onAddClick}>
          <span className="sidebar-icon">+</span>
          <span>Ajouter</span>
        </button>
        <div className="sidebar-foot-row">
          <ThemeToggle />
          <PrivacyToggle />
          {onRefresh && (
            <button
              type="button"
              className={`sidebar-refresh${loading ? " sidebar-refresh-spinning" : ""}`}
              onClick={onRefresh}
              disabled={loading}
              aria-label="Rafraîchir les données"
              title="Rafraîchir les données"
            >
              ↻
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
