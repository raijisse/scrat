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
}

export function Topbar({ onBurgerClick, loading }: Props) {
  const { pathname } = useLocation();
  const label = CRUMB_LABELS[pathname] ?? "Scrat";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="topbar-burger"
          onClick={onBurgerClick}
          aria-label="Ouvrir le menu"
        >
          ☰
        </button>
        <div className="topbar-crumb">
          ▸ <b>{label}</b>
          {loading && <span className="topbar-loading" />}
        </div>
      </div>
      <div className="topbar-search" aria-disabled="true">
        <span>⌕</span>
        <span>Rechercher…</span>
        <kbd>⌘K</kbd>
      </div>
    </header>
  );
}
