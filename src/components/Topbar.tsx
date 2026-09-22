import { useLocation } from "react-router-dom";
import "./Topbar.css";
import { Icon } from "./icons/Icon";

const CRUMB_LABELS: Record<string, string> = {
  "/": "Dashboard",
  "/investissements": "Actions & Fonds",
  "/livrets": "Livrets",
  "/immobilier": "Immobilier",
  "/objectifs": "Objectifs",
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
    // data-tauri-drag-region : en barre de titre Overlay (tauri.conf.json), la
    // webview couvre la bande du haut — sans cet attribut la fenêtre macOS n'a
    // AUCUNE poignée de déplacement. Ne déclenche que sur le fond de la barre
    // (les clics sur les boutons enfants restent normaux) ; inerte sur le web.
    <header className="topbar" data-tauri-drag-region>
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
            <Icon name="refresh" />
          </button>
        )}
      </div>
    </header>
  );
}
