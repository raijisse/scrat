import { NavLink } from "react-router-dom";
import { ThemeToggle } from "./ThemeToggle";
import { PrivacyToggle } from "./PrivacyToggle";
import type { Profile } from "../types";
import "./Sidebar.css";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: "◆", end: true },
  { to: "/investissements", label: "Actions & Fonds", icon: "≡" },
  { to: "/livrets", label: "Livrets", icon: "▣" },
  { to: "/immobilier", label: "Immobilier", icon: "⌂" },
  { to: "/objectifs", label: "Objectifs", icon: "◎" },
  { to: "/settings", label: "Réglages", icon: "⚙" },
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

export function Sidebar({ onAddClick, profiles, currentProfile, onProfileSwitch, onRefresh, loading, onSearchClick }: Props) {
  return (
    <aside id="sidebar" className="sidebar">
      <div className="sidebar-brand">
        <div className="sidebar-mark" aria-hidden="true">
          <svg viewBox="0 0 96 96" width="100%" height="100%">
            <defs>
              <linearGradient id="sidebarMarkGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#a78bfa" />
                <stop offset="0.5" stopColor="#8b5cf6" />
                <stop offset="1" stopColor="#6d28d9" />
              </linearGradient>
            </defs>
            <rect width="96" height="96" rx="22" fill="url(#sidebarMarkGrad)" />
            <g fill="none" stroke="#ffffff" strokeLinejoin="round">
              <path d="M48 26 L70 70 L26 70 Z" strokeWidth="6.5" />
              <path d="M48 41 L61 67 L35 67 Z" strokeWidth="6" />
            </g>
            <path d="M48 54 L55 65 L41 65 Z" fill="#ffffff" stroke="#ffffff" strokeWidth="4" strokeLinejoin="round" />
          </svg>
        </div>
        <ThemeToggle />
        <PrivacyToggle />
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
    </aside>
  );
}
