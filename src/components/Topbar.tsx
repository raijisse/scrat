import { Link } from "react-router-dom";
import { PrivacyToggle } from "./PrivacyToggle";
import { Icon } from "./icons/Icon";
import "./Topbar.css";

export interface Crumb {
  label: string;
  /** Absent sur le dernier maillon : on ne se lie pas à la page où l'on est. */
  to?: string;
}

interface Props {
  /** Fil d'ariane construit par AppShell, qui seul connaît les comptes. */
  crumbs?: Crumb[];
  onBurgerClick?: () => void;
  loading?: boolean;
  sidebarOpen?: boolean;
  onRefresh?: () => void;
  onSearchClick?: () => void;
}

/**
 * Barre supérieure.
 *
 * Elle existait mais était `display: none` partout sauf en dessous de 599px :
 * sur desktop, l'app n'avait aucun contexte, aucune recherche visible et aucune
 * action globale — ce qui lui enlevait toute impression d'application.
 *
 * Sur desktop elle ne porte PAS la poignée de déplacement de la fenêtre macOS :
 * celle-ci reste `.appshell-dragstrip`, une bande fixe de 36px sous laquelle la
 * barre vient se placer (cf. AppShell.css). Toucher à ce mécanisme est un piège
 * connu — le `data-tauri-drag-region` déclaratif ne se déclenche pas dans ce
 * montage, seul l'appel manuel à startDragging fonctionne.
 * L'attribut reste néanmoins posé ici : en dessous de 599px la bande est
 * masquée pour ne pas voler les clics de cette barre, qui devient alors la
 * seule zone de déplacement.
 */
export function Topbar({ crumbs = [], onBurgerClick, loading, sidebarOpen, onRefresh, onSearchClick }: Props) {
  return (
    // data-tauri-drag-region conservé : en dessous de 599px, .appshell-dragstrip
    // est masquée pour ne pas voler les clics de cette barre, et c'est alors elle
    // la seule zone de déplacement. Un test garde cet attribut — régression du
    // bug « fenêtre indéplaçable ». Sur desktop c'est la bande fixe qui sert de
    // poignée, via son handler manuel : ne pas déplacer ce mécanisme.
    <header className="topbar" data-tauri-drag-region>
      <button
        className="topbar-burger"
        onClick={onBurgerClick}
        aria-label={sidebarOpen ? "Fermer le menu" : "Ouvrir le menu"}
        aria-expanded={sidebarOpen ?? false}
        aria-controls="sidebar"
      >
        ☰
      </button>

      <nav className="topbar-crumb" aria-label="Fil d'ariane">
        {crumbs.map((c, i) => (
          <span key={`${c.label}-${i}`} className="topbar-crumb-part">
            {i > 0 && <span className="topbar-crumb-sep" aria-hidden="true">/</span>}
            {c.to ? <Link to={c.to}>{c.label}</Link> : <b aria-current="page">{c.label}</b>}
          </span>
        ))}
        {loading && <span className="topbar-loading" />}
      </nav>

      <div className="topbar-right">
        {onSearchClick && (
          <button type="button" className="topbar-search" onClick={onSearchClick} title="Aller à… (⌘K)">
            <Icon name="search" size={14} />
            <span className="topbar-search-label">Rechercher</span>
            <kbd>⌘K</kbd>
          </button>
        )}
        <PrivacyToggle />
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
