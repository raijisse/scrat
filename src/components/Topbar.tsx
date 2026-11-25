import { NavLink } from "react-router-dom";
import { usePrivacy } from "../PrivacyContext";
import { ScopePill } from "./shell/ScopeSwitcher";
import { ShellIcon } from "./shell/ShellIcon";
import "./Topbar.css";

interface Props {
  onSearchClick: () => void;
}

/**
 * En-tête compact du téléphone (< 600 px) : pilule de périmètre à gauche,
 * recherche, confidentialité et Réglages à droite, cibles de 44 px. Collant
 * en haut : c'est le DOCUMENT qui défile, pas un conteneur à 100dvh.
 *
 * data-tauri-drag-region conservé : dans une fenêtre Mac rétrécie sous 600 px,
 * la bande de déplacement est masquée (elle volerait les clics de cette barre)
 * et c'est cette barre qui sert de poignée. Un test garde l'attribut.
 */
export function Topbar({ onSearchClick }: Props) {
  const { hidden, toggle } = usePrivacy();
  return (
    <header className="topbar" data-tauri-drag-region>
      <ScopePill />
      <div className="topbar-icons">
        <button type="button" className="topbar-ib" aria-label="Rechercher" onClick={onSearchClick}>
          <ShellIcon name="search" size={22} />
        </button>
        <button
          type="button"
          className="topbar-ib"
          data-tour="privacy-toggle"
          aria-pressed={hidden}
          aria-label={hidden ? "Afficher les montants" : "Masquer les montants"}
          onClick={toggle}
        >
          <ShellIcon name={hidden ? "eye-off" : "eye"} size={22} />
        </button>
        <NavLink to="/reglages" className="topbar-ib" aria-label="Réglages">
          <ShellIcon name="settings" size={22} />
        </NavLink>
      </div>
    </header>
  );
}
