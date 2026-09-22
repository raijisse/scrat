import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePrivacy } from "../../PrivacyContext";
import { useAppData } from "../../AppDataContext";
import { titleForPath } from "./nav";
import { ProfileSheet } from "./ProfileSheet";
import "./MobileTopBar.css";
import { Icon } from "../icons/Icon";

interface Props {
  onSearch: () => void;
}

/** Top bar mobile : titre dérivé de la route + recherche, confidentialité,
 *  Réglages, et avatar profil (menu simple en Ph1 ; bottom-sheet en Ph3). */
export function MobileTopBar({ onSearch }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { hidden, toggle } = usePrivacy();
  const { profiles, currentProfile } = useAppData();
  const [menuOpen, setMenuOpen] = useState(false);
  const me = profiles.find((p) => p.id === currentProfile);
  const initial = me?.name?.[0]?.toUpperCase() ?? "?";

  return (
    <header className="mobile-topbar">
      <h1 className="mobile-topbar-title">{titleForPath(pathname)}</h1>
      <div className="mobile-topbar-actions">
        <button type="button" className="mobile-topbar-btn" aria-label="Rechercher" onClick={onSearch}><Icon name="search" /></button>
        <button
          type="button"
          className="mobile-topbar-btn"
          aria-label={hidden ? "Afficher les montants" : "Masquer les montants"}
          aria-pressed={hidden}
          onClick={toggle}
        >
          {hidden ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
        <button type="button" className="mobile-topbar-btn" aria-label="Réglages" onClick={() => navigate("/settings")}>⚙︎</button>
        {profiles.length > 1 ? (
          <button
            type="button"
            className="mobile-topbar-avatar"
            aria-label="Changer de profil"
            style={{ background: me?.color }}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {initial}
          </button>
        ) : (
          <span className="mobile-topbar-avatar" aria-hidden="true" style={{ background: me?.color }}>{initial}</span>
        )}
        {profiles.length > 1 && (
          <ProfileSheet open={menuOpen} onClose={() => setMenuOpen(false)} />
        )}
      </div>
    </header>
  );
}
