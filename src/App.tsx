import { useEffect, useState } from "react";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { AppShell } from "./components/AppShell";
import { MobileShell } from "./components/mobile/MobileShell";
import { ServerSetup } from "./components/ServerSetup";
import { isTauri, isIOS } from "./platform";
import { AppDataProvider, useAppData } from "./AppDataContext";
import { DashboardPage } from "./pages/DashboardPage";
import { ComptesDetailPage } from "./pages/ComptesDetailPage";
import { InvestissementsPage } from "./pages/InvestissementsPage";
import { LivretsPage } from "./pages/LivretsPage";
import { CryptoPage } from "./pages/CryptoPage";
import { ImmobilierPage } from "./pages/ImmobilierPage";
import { ObjectifsPage } from "./pages/ObjectifsPage";
import { FaireLePointPage } from "./pages/FaireLePointPage";
import { SettingsPage } from "./pages/SettingsPage";
import { CumulGate } from "./components/CumulGate";
import { CoinCelebration } from "./components/CoinCelebration";
import { MilestoneToast } from "./components/MilestoneToast";
import { NewYearBanner } from "./components/NewYearBanner";
import { applyTheme, migrateLegacyTheme, STORAGE_KEY as THEME_KEY } from "./utils/theme";
import { applyScale, getStoredScale } from "./utils/appearance";
import { PrivacyProvider } from "./PrivacyContext";
import { PerfUnitProvider } from "./PerfUnitContext";
import { OnboardingGate } from "./components/OnboardingGate";
import { TourProvider } from "./components/tour/TourProvider";
import { TourPanel } from "./components/tour/TourPanel";

// Apply theme + appearance before first paint.
// Lecture seule, pas getStoredTheme() : celui-ci ENREGISTRE « halo » par défaut,
// et ce module est évalué avant l'écran de connexion web, qui doit pouvoir
// suivre le thème du système tant que rien n'a été choisi.
let storedTheme: string | null = null;
try { storedTheme = localStorage.getItem(THEME_KEY); } catch { /* stockage indisponible */ }
applyTheme(migrateLegacyTheme(storedTheme));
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

function AppShellRoutes() {
  return (
    <Routes>
      <Route element={isIOS ? <MobileShell /> : <AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="/investissements" element={<InvestissementsPage />} />
        <Route path="/livrets" element={<LivretsPage />} />
        <Route path="/crypto" element={<CryptoPage />} />
        <Route path="/immobilier" element={<ImmobilierPage />} />
        <Route path="/comptes/:accountId" element={<CumulGate><ComptesDetailPage /></CumulGate>} />
        <Route path="/objectifs" element={<CumulGate><ObjectifsPage /></CumulGate>} />
        <Route path="/point" element={<CumulGate><FaireLePointPage /></CumulGate>} />
        <Route path="/settings" element={<CumulGate><SettingsPage /></CumulGate>} />
        {/* Redirects for old/stale paths */}
        <Route path="/badges" element={<Navigate to="/objectifs" replace />} />
        <Route path="/patrimoine" element={<Navigate to="/immobilier" replace />} />
        <Route path="/comptes" element={<Navigate to="/investissements" replace />} />
        <Route path="/portfolio" element={<Navigate to="/investissements" replace />} />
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
      <BrowserRouter>
        <AppDataProvider
          onMilestone={(msg) => setMilestoneMsg(msg)}
          onCoinCelebrate={() => setCoinTrigger((n) => n + 1)}
        >
          <PrivacyProvider>
            <PerfUnitProvider>
              <CoinCelebration trigger={coinTrigger} />
              {milestoneMsg && (
                <MilestoneToast message={milestoneMsg} onDone={() => setMilestoneMsg(null)} />
              )}
              <AppOverlays />
              <TourProvider>
                <OnboardingGate />
                <AppShellRoutes />
                <TourPanel />
              </TourProvider>
              {serverModalOpen && (
                <ServerSetup asModal onClose={() => setServerModalOpen(false)} />
              )}
            </PerfUnitProvider>
          </PrivacyProvider>
        </AppDataProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}

export default App;
