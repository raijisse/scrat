import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePrivacy } from "../../PrivacyContext";
import { useAppData } from "../../AppDataContext";
import { titleForPath } from "./nav";
import "./MobileTopBar.css";

interface Props {
  onSearch: () => void;
}

/** Top bar mobile : titre dérivé de la route + recherche, confidentialité,
 *  Réglages, et avatar profil (menu simple en Ph1 ; bottom-sheet en Ph3). */
export function MobileTopBar({ onSearch }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { hidden, toggle } = usePrivacy();
  const { profiles, currentProfile, switchProfile } = useAppData();
  const [menuOpen, setMenuOpen] = useState(false);
  const me = profiles.find((p) => p.id === currentProfile);
  const initial = me?.name?.[0]?.toUpperCase() ?? "?";

  return (
    <header className="mobile-topbar">
      <h1 className="mobile-topbar-title">{titleForPath(pathname)}</h1>
      <div className="mobile-topbar-actions">
        <button type="button" className="mobile-topbar-btn" aria-label="Rechercher" onClick={onSearch}>⌕</button>
        <button
          type="button"
          className="mobile-topbar-btn"
          aria-label={hidden ? "Afficher les montants" : "Masquer les montants"}
          aria-pressed={hidden}
          onClick={toggle}
        >
          {hidden ? "🙈" : "👁"}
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
        {menuOpen && profiles.length > 1 && (
          <div className="mobile-profile-menu" role="menu">
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                className={`mobile-profile-item${p.id === currentProfile ? " mobile-profile-item-active" : ""}`}
                onClick={() => { switchProfile(p.id); setMenuOpen(false); }}
              >
                <span className="mobile-profile-dot" style={{ background: p.color }}>{p.name[0]?.toUpperCase() ?? "?"}</span>
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}
