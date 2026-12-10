import { useEffect, useState } from "react";
import { BrowserRouter, HashRouter, Route, Routes, Navigate, useLocation, useParams } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { AppShell } from "./components/AppShell";
import { ServerSetup } from "./components/ServerSetup";
import { isTauri, isIOS } from "./platform";
import { AppDataProvider, useAppData } from "./AppDataContext";
import { DashboardPage } from "./pages/DashboardPage";
import { ComptesDetailPage } from "./pages/ComptesDetailPage";
import { PatrimoinePage } from "./pages/PatrimoinePage";
import { PropertyDetailPage } from "./pages/PropertyDetailPage";
import { FiscalitePage } from "./pages/FiscalitePage";
import { AbonnementsPage } from "./pages/AbonnementsPage";
import { ProjectDetailPage } from "./pages/ProjectDetailPage";
import { ObjectifsPage } from "./pages/ObjectifsPage";
import { MarchesPage } from "./pages/MarchesPage";
import { StockPage } from "./pages/StockPage";
import { FaireLePointPage } from "./pages/FaireLePointPage";
import { SettingsPage } from "./pages/SettingsPage";
import { BilanPage } from "./pages/BilanPage";
import { AccountRoute, DataRoute } from "./components/shell/ScopeGates";
import { LEGACY_SECTION_GROUP, accountPath, patrimoinePath } from "./components/shell/routes";
import { CoinCelebration } from "./components/CoinCelebration";
import { MilestoneToast } from "./components/MilestoneToast";
import { NewYearBanner } from "./components/NewYearBanner";
import { initTheme } from "./utils/theme";
import { applyScale, applyStyle, getStoredScale, getStoredStyle } from "./utils/appearance";
import { PrivacyProvider } from "./PrivacyContext";
import { PerfUnitProvider } from "./PerfUnitContext";
import { OnboardingGate } from "./components/OnboardingGate";
import { TourProvider } from "./components/tour/TourProvider";
import { TourPanel } from "./components/tour/TourPanel";
import { ToastProvider } from "./components/ui";
import { IS_DEMO } from "./demo/mode";

// La démo est servie par un simple serveur statique (GitHub Pages…), sans
// renvoi des adresses profondes vers index.html : routes dans le fragment.
const Router = IS_DEMO ? HashRouter : BrowserRouter;

// Apply theme + appearance before first paint. Sans choix enregistré, le thème
// est « auto » : il suit le système, en direct, comme l'écran de connexion qui
// le précède — un iPhone en sombre ne repasse plus en clair une fois connecté.
initTheme();
applyStyle(getStoredStyle());
applyScale(getStoredScale());

function AppOverlays() {
  const { accounts, currency, showNewYear, setShowNewYear, reload } = useAppData();
  return (
    <>
      {showNewYear && (
        <NewYearBanner
          accounts={accounts}
          previousYear={new Date().getFullYear() - 1}
          currency={currency}
          onComplete={() => { setShowNewYear(false); reload(); }}
        />
      )}
    </>
  );
}

/** /comptes/:id → /patrimoine/:id, la requête éventuelle conservée. */
function LegacyAccountRedirect() {
  const { accountId = "" } = useParams();
  const { search } = useLocation();
  return <Navigate to={`${accountPath(accountId)}${search}`} replace />;
}

/**
 * Routes de la refonte (spec §1). Les anciennes adresses redirigent : signets,
 * PWA épinglée et liens internes pas encore migrés (/comptes/…, /settings)
 * continuent de marcher.
 *
 * Gardes transitoires : la fiche compte et les objectifs historiques écrivent
 * sans viser de profil ; en foyer, ils proposent d'ouvrir le bon profil. À
 * retirer (foyerReady / ProfileRequired) quand ces pages passent par
 * useWriteProfile().
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="/patrimoine" element={<PatrimoinePage />} />
        <Route path="/patrimoine/biens/:propertyId" element={<DataRoute><PropertyDetailPage /></DataRoute>} />
        <Route path="/patrimoine/:accountId" element={<AccountRoute foyerReady><ComptesDetailPage /></AccountRoute>} />
        <Route path="/point" element={<FaireLePointPage />} />
        <Route path="/fiscalite" element={<FiscalitePage />} />
        <Route path="/abonnements" element={<AbonnementsPage />} />
        <Route path="/objectifs" element={<ObjectifsPage />} />
        <Route path="/objectifs/projet/:profileId/:projectId" element={<DataRoute><ProjectDetailPage /></DataRoute>} />
        <Route path="/marches" element={<MarchesPage />} />
        <Route path="/marches/:ticker" element={<StockPage />} />
        <Route path="/reglages" element={<SettingsPage />} />
        <Route path="/bilan/:annee" element={<BilanPage />} />
        {/* Anciennes adresses */}
        {Object.entries(LEGACY_SECTION_GROUP).map(([section, groupe]) => (
          <Route key={section} path={`/${section}`} element={<Navigate to={patrimoinePath({ groupe })} replace />} />
        ))}
        <Route path="/comptes/:accountId" element={<LegacyAccountRedirect />} />
        <Route path="/comptes" element={<Navigate to="/patrimoine" replace />} />
        <Route path="/portfolio" element={<Navigate to={patrimoinePath({ groupe: "bourse" })} replace />} />
        <Route path="/settings" element={<Navigate to="/reglages" replace />} />
        <Route path="/badges" element={<Navigate to="/objectifs" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function App() {
  const [milestoneMsg, setMilestoneMsg] = useState<string | null>(null);
  const [coinTrigger, setCoinTrigger] = useState(0);
  const [serverModalOpen, setServerModalOpen] = useState(false);

  // Desktop only: native macOS menu item "Serveur…" (Task 10) emits this
  // Tauri event to let the user reconfigure the backend without quitting.
  useEffect(() => {
    if (!(isTauri && !isIOS)) return;
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) =>
      listen("open-server-settings", () => setServerModalOpen(true)).then((u) => { un = u; })
    );
    return () => un?.();
  }, []);

  return (
    // reducedMotion="user" : framer-motion coupe de lui-même les animations de
    // transform et de layout quand le système le demande. C'est le pendant JS du
    // garde @media global de styles.css — sans lui, le CSS serait protégé et pas
    // les transitions de route ni l'élément partagé.
    <MotionConfig reducedMotion="user">
      <Router>
        <AppDataProvider
          onMilestone={(msg) => setMilestoneMsg(msg)}
          onCoinCelebrate={() => setCoinTrigger((n) => n + 1)}
        >
          <PrivacyProvider>
            <PerfUnitProvider>
              <ToastProvider>
                <CoinCelebration trigger={coinTrigger} />
                {milestoneMsg && (
                  <MilestoneToast message={milestoneMsg} onDone={() => setMilestoneMsg(null)} />
                )}
                <AppOverlays />
                <TourProvider>
                  <OnboardingGate />
                  <AppRoutes />
                  <TourPanel />
                </TourProvider>
                {serverModalOpen && (
                  <ServerSetup asModal onClose={() => setServerModalOpen(false)} />
                )}
              </ToastProvider>
            </PerfUnitProvider>
          </PrivacyProvider>
        </AppDataProvider>
      </Router>
    </MotionConfig>
  );
}

export default App;
