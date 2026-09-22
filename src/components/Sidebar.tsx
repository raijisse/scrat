import { useState } from "react";
import { NavLink } from "react-router-dom";
import { ThemeToggle } from "./ThemeToggle";
import { PrivacyToggle } from "./PrivacyToggle";
import { NavIcon, type NavIconName } from "./icons/NavIcon";
import type { Profile } from "../types";
import "./Sidebar.css";
import { Icon } from "./icons/Icon";

const NAV_ITEMS: { to: string; label: string; icon: NavIconName; end?: boolean }[] = [
  { to: "/", label: "Dashboard", icon: "home", end: true },
  { to: "/investissements", label: "Actions & Fonds", icon: "invest" },
  { to: "/livrets", label: "Livrets", icon: "livrets" },
  { to: "/crypto", label: "Crypto", icon: "crypto" },
  { to: "/immobilier", label: "Immobilier", icon: "immo" },
  { to: "/objectifs", label: "Objectifs", icon: "objectifs" },
  { to: "/point", label: "Faire le point", icon: "point" },
  { to: "/settings", label: "Réglages", icon: "settings" },
];

interface Props {
  profiles: Profile[];
  currentProfile: string;
  onProfileSwitch: (id: string) => void;
  onAddProfile?: (name: string) => Promise<void>;
  accountsCount?: number;
  onRefresh?: () => void;
  loading?: boolean;
  onSearchClick?: () => void;
}

export function Sidebar({ profiles, currentProfile, onProfileSwitch, onAddProfile, onRefresh, loading, onSearchClick }: Props) {
  const [addingProfile, setAddingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [addProfileError, setAddProfileError] = useState<string | null>(null);

  const confirmAddProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProfileName.trim();
    if (!name) return;
    setAddProfileError(null);
    try {
      await onAddProfile?.(name);
      setNewProfileName("");
      setAddingProfile(false);
    } catch {
      // Garde le formulaire ouvert (id dupliqué, lien offline…) plutôt que
      // de le refermer silencieusement sur un échec.
      setAddProfileError("Impossible d'ajouter le profil.");
    }
  };

  const cancelAddProfile = () => {
    setNewProfileName("");
    setAddingProfile(false);
    setAddProfileError(null);
  };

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
            <Icon name="search" />
          </button>
        )}
      </div>

      <nav className="sidebar-nav" data-tour="nav-sections">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `sidebar-item${isActive ? " sidebar-item-active" : ""}`
            }
          >
            <span className="sidebar-icon"><NavIcon name={item.icon} size={17} tone="current" /></span>
            <span className="sidebar-label">{item.label}</span>
          </NavLink>
        ))}
      </nav>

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
      {onAddProfile && (
        addingProfile ? (
          <>
            <form className="sidebar-add-profile-form" onSubmit={confirmAddProfile}>
              <input
                autoFocus
                className="sidebar-add-profile-input"
                placeholder="Prénom"
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
              />
              <button type="submit" className="sidebar-add-profile-confirm" aria-label="Ajouter"><Icon name="check" /></button>
              <button type="button" className="sidebar-add-profile-cancel" aria-label="Annuler" onClick={cancelAddProfile}><Icon name="close" /></button>
            </form>
            {addProfileError && (
              <p className="sidebar-add-profile-error" role="alert">{addProfileError}</p>
            )}
          </>
        ) : (
          <button
            type="button"
            className="sidebar-profile sidebar-add-profile"
            onClick={() => setAddingProfile(true)}
          >
            <span className="sidebar-avatar sidebar-add-avatar" aria-hidden="true">+</span>
            <span>Ajouter un profil</span>
          </button>
        )
      )}

      <div className="sidebar-foot">
        {onRefresh && (
          <button
            type="button"
            className={`sidebar-refresh${loading ? " sidebar-refresh-spinning" : ""}`}
            onClick={onRefresh}
            disabled={loading}
            aria-label="Rafraîchir les données"
            title="Rafraîchir les données"
          >
            <Icon name="refresh" />
          </button>
        )}
      </div>
    </aside>
  );
}
