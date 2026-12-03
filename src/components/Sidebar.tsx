import { Fragment } from "react";
import { NavLink } from "react-router-dom";
import { useThemeChoice } from "../utils/theme";
import { useIsReader } from "../utils/access";
import { ScopeSwitcher } from "./shell/ScopeSwitcher";
import { ScratMark, ShellIcon, type ShellIconName } from "./shell/ShellIcon";
import "./Sidebar.css";

interface NavItem {
  to: string;
  label: string;
  icon: ShellIconName;
  end?: boolean;
}

/** Cinq destinations. Plus de montant par section : la sidebar navigue,
 *  l'accueil et le patrimoine chiffrent. Les abonnements ont la leur : ni
 *  patrimoine, ni fiscalité, ni place sur l'Accueil. */
export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Accueil", icon: "home", end: true },
  { to: "/patrimoine", label: "Patrimoine", icon: "layers" },
  { to: "/marches", label: "Marchés", icon: "market" },
  { to: "/objectifs", label: "Objectifs", icon: "target" },
  { to: "/fiscalite", label: "Fiscalité & foyer", icon: "fiscal" },
  { to: "/abonnements", label: "Abonnements", icon: "calendar" },
];

interface Props {
  onSearchClick: () => void;
  /** Comptes et biens à mettre à jour ce mois-ci (badge de « Faire le point »). */
  pointCount: number;
  /** Échéances programmées à confirmer (pastille de l'Accueil). */
  dueCount?: number;
}

/** Segment Clair / Sombre / Auto du pied de sidebar (Auto suit le système). */
function ThemeSegment() {
  const [choice, setTheme] = useThemeChoice();
  return (
    <div className="sb-theme" role="radiogroup" aria-label="Thème">
      {([["halo", "Clair", "sun"], ["geek", "Sombre", "moon"], ["auto", "Auto", "auto"]] as const).map(([value, label, icon]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          aria-label={label}
          title={label}
          className={`sb-theme-opt${choice === value ? " sb-theme-on" : ""}`}
          onClick={() => setTheme(value)}
        >
          <ShellIcon name={icon} size={16} />
          <span className="sb-label">{label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Sidebar du bureau (spec §1) : 256 px à partir de 1200 px, rail d'icônes de
 * 72 px entre 600 et 1199 px (libellés en info-bulle). Sticky sur toute la
 * hauteur, au-dessus du contenu pour que le popover du périmètre le recouvre.
 */
export function Sidebar({ onSearchClick, pointCount, dueCount = 0 }: Props) {
  // Lien de partage : rien à saisir, pas de « Faire le point ».
  const reader = useIsReader();
  return (
    <aside id="sidebar" className="sb" aria-label="Barre latérale">
      <div className="sb-brand">
        <ScratMark size={30} />
        <span className="sb-label sb-word">Scrat</span>
        <button type="button" className="sb-search" onClick={onSearchClick} title="Rechercher (⌘K)" aria-label="Rechercher">
          <ShellIcon name="search" size={18} />
        </button>
      </div>

      <nav className="sb-nav" data-tour="nav-sections" aria-label="Navigation principale">
        {NAV_ITEMS.map((item) => {
          const count = item.to === "/" ? dueCount : 0;
          return (
            <Fragment key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                title={item.label}
                aria-label={count > 0 ? `${item.label}, ${count} à confirmer` : undefined}
                className={({ isActive }) => `sb-link${isActive ? " sb-link-on" : ""}`}
              >
                <ShellIcon name={item.icon} />
                <span className="sb-label">{item.label}</span>
                {count > 0 && <span className="sb-count" aria-hidden="true">{count}</span>}
              </NavLink>
              {item.to === "/" && !reader && (
                <NavLink
                  to="/point"
                  className={({ isActive }) => `sb-point${isActive ? " sb-point-on" : ""}`}
                  title="Faire le point"
                  aria-label={pointCount > 0 ? `Faire le point, ${pointCount} à mettre à jour` : "Faire le point"}
                >
                  <ShellIcon name="point" />
                  <span className="sb-label">Faire le point</span>
                  {pointCount > 0 && <span className="sb-badge" aria-hidden="true">{pointCount}</span>}
                </NavLink>
              )}
            </Fragment>
          );
        })}
      </nav>

      <div className="sb-foot">
        <NavLink to="/reglages" title="Réglages" className={({ isActive }) => `sb-link${isActive ? " sb-link-on" : ""}`}>
          <ShellIcon name="settings" />
          <span className="sb-label">Réglages</span>
        </NavLink>
        <ThemeSegment />
        <ScopeSwitcher />
      </div>
    </aside>
  );
}
