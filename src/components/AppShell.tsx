import { useCallback, useEffect, useMemo, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { SearchPalette, type AddAccountSection } from "./SearchPalette";
import { AccountForm } from "./AccountForm";
import { RouteTransition } from "./RouteTransition";
import { StatusBanners } from "./StatusBanners";
import { OfflineNoData } from "./OfflineNoData";
import { TabBar } from "./shell/TabBar";
import { ShellIcon } from "./shell/ShellIcon";
import { countPointItems } from "./shell/pointItems";
import { scrollToAnchor } from "./shell/scrollToAnchor";
import { useStandaloneGestures } from "./shell/useStandaloneGestures";
import { useThemeColorMeta } from "./shell/useThemeColorMeta";
import { useAppData } from "../AppDataContext";
import { useIsPhone } from "../platform";
import { useReviewReminder } from "../utils/reviewReminder";
import { usePriceAlertNotifier } from "../utils/priceAlertNotifier";
import { useMarketSummary } from "./marches/useMarket";
import { useIsReader } from "../utils/access";
import { useLegacyZoneMigration } from "../utils/useLegacyZoneMigration";
import { interestDues } from "../utils/interestDues";
import { localIsoDate } from "../utils/dates";
import "./AppShell.css";

/**
 * Le shell unique, responsive (spec §1) : sidebar de 256 px (rail de 72 px
 * entre 600 et 1199 px), et sous 600 px un en-tête compact + une barre
 * d'onglets. Le DOCUMENT défile dans tous les cas — plus de conteneur à
 * 100dvh, ce qui rend au téléphone sa barre d'adresse qui se replie, le
 * retour en haut par la barre d'état et la restauration du défilement.
 */
export function AppShell() {
  const { accounts, entries, properties, propertyUpdates, reload, offlineNoData, dueOccurrences = [], operations } = useAppData();
  const isPhone = useIsPhone();
  const reader = useIsReader();
  const { pathname, hash } = useLocation();
  const [searchOpen, setSearchOpen] = useState(false);
  const [adding, setAdding] = useState<AddAccountSection | null>(null);
  useReviewReminder();
  usePriceAlertNotifier(useMarketSummary().hits);
  useThemeColorMeta();
  useLegacyZoneMigration();

  // Le badge du point : recalculé quand les données changent, figé dans la
  // journée (une date par rendu ferait varier le compte à minuit pile).
  const today = new Date().toDateString();
  const pointCount = useMemo(
    () => countPointItems({ accounts, entries, properties, propertyUpdates }, new Date(today)).total,
    [accounts, entries, properties, propertyUpdates, today],
  );

  // Échéances à confirmer : pastille de l'Accueil (rien pour un lien de partage ; une échéance déjà dans un relevé se passe, ne se confirme pas).
  // Avec les intérêts de l'année passée des livrets, dès le 1er janvier (S2).
  const dueCount = reader
    ? 0
    : dueOccurrences.filter((d) => !d.covered_by).length + interestDues({ accounts, entries, operations }, localIsoDate(new Date(today))).length;

  // ⌘K / Ctrl+K ouvre/ferme la palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        const el = e.target as HTMLElement | null;
        const inField = el != null
          && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
        // On ignore ⌘K dans un champ de saisie, sauf celui de la palette elle-même.
        if (inField && !el.classList.contains("palette-input")) return;
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Changer de page repart du haut : le document défile, sa position
  // survivrait sinon d'une page à l'autre. Les filtres (?groupe=…) non. Un
  // lien vers une carte (/fiscalite#sortie) défile jusqu'à elle, quitte à
  // l'attendre si les données chargent encore.
  useEffect(() => {
    const anchor = decodeURIComponent(hash.slice(1));
    if (anchor) return scrollToAnchor(anchor);
    if (window.scrollY > 0) window.scrollTo(0, 0);
  }, [pathname, hash]);

  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const refresh = useCallback(() => reload(), [reload]);
  const { pull, refreshing } = useStandaloneGestures(isPhone, refresh);

  return (
    <div className={`shell${isPhone ? " shell-phone" : ""}`}>
      {/* Poignée de déplacement de la fenêtre macOS (barre de titre Overlay).
          Affichée uniquement sous .tauri (cf. AppShell.css) — inerte sur le
          web. Le handler MANUEL startDragging est LE mécanisme qui fonctionne :
          le script injecté par data-tauri-drag-region ne se déclenche pas dans
          ce montage (vérifié 2026-07-07). La permission
          core:window:allow-start-dragging reste requise pour cet invoke. */}
      <div
        className="appshell-dragstrip"
        data-tauri-drag-region
        aria-hidden="true"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          import("@tauri-apps/api/window")
            .then(({ getCurrentWindow }) => getCurrentWindow().startDragging())
            .catch(() => {}); // hors Tauri (web) : import/invoke échouent, la bande est de toute façon display:none
        }}
      />
      {!isPhone && <Sidebar onSearchClick={openSearch} pointCount={pointCount} dueCount={dueCount} />}
      <div className="shell-main">
        {isPhone && <Topbar onSearchClick={openSearch} />}
        {pull > 0 && (
          <div className="shell-pull" style={{ height: pull }} aria-hidden="true">
            <span className={`shell-pull-icon${refreshing ? " shell-pull-spin" : ""}`}>
              <ShellIcon name="point" size={18} />
            </span>
          </div>
        )}
        <main className="appshell-content">
          <StatusBanners />
          {offlineNoData ? (
            <OfflineNoData onRetry={() => reload()} />
          ) : (
            <RouteTransition>
              <Outlet />
            </RouteTransition>
          )}
        </main>
      </div>
      {isPhone && <TabBar pointCount={pointCount} dueCount={dueCount} />}
      <SearchPalette open={searchOpen} onClose={closeSearch} onAddAccount={setAdding} />
      {adding && <AccountForm section={adding} onClose={() => { setAdding(null); reload(); }} />}
    </div>
  );
}
