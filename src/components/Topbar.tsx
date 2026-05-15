import { useLocation } from "react-router-dom";
import "./Topbar.css";

const CRUMB_LABELS: Record<string, string> = {
  "/": "Dashboard",
  "/comptes": "Comptes",
  "/portfolio": "Portfolio",
  "/patrimoine": "Patrimoine",
  "/badges": "Badges",
};

interface Props {
  onBurgerClick?: () => void;
  loading?: boolean;
  sidebarOpen?: boolean;
  onRefresh?: () => void;
}

export function Topbar({ onBurgerClick, loading, sidebarOpen, onRefresh }: Props) {
  const { pathname } = useLocation();
  const label = CRUMB_LABELS[pathname] ?? "Scrat";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="topbar-burger"
          onClick={onBurgerClick}
          aria-label={sidebarOpen ? "Fermer le menu" : "Ouvrir le menu"}
          aria-expanded={sidebarOpen ?? false}
          aria-controls="sidebar"
        >
          ☰
        </button>
        <div className="topbar-crumb">
          ▸ <b>{label}</b>
          {loading && <span className="topbar-loading" />}
        </div>
      </div>
      <div className="topbar-right">
        {onRefresh && (
          <button
            type="button"
            className={`topbar-refresh${loading ? " topbar-refresh-spinning" : ""}`}
            onClick={onRefresh}
            disabled={loading}
            aria-label="Rafraîchir les données"
            title="Rafraîchir les données"
          >
            ↻
          </button>
        )}
        <div className="topbar-search" aria-disabled="true">
          <span>⌕</span>
          <span>Rechercher…</span>
          <kbd>⌘K</kbd>
        </div>
      </div>
    </header>
  );
}
