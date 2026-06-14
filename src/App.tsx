import { useState } from "react";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { AppDataProvider, useAppData } from "./AppDataContext";
import { DashboardPage } from "./pages/DashboardPage";
import { ComptesDetailPage } from "./pages/ComptesDetailPage";
import { InvestissementsPage } from "./pages/InvestissementsPage";
import { LivretsPage } from "./pages/LivretsPage";
import { ImmobilierPage } from "./pages/ImmobilierPage";
import { ObjectifsPage } from "./pages/ObjectifsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { CoinCelebration } from "./components/CoinCelebration";
import { MilestoneToast } from "./components/MilestoneToast";
import { NewYearBanner } from "./components/NewYearBanner";
import { EntryFormModal } from "./components/EntryFormModal";
import { TabbedForm } from "./components/TabbedForm";
import { applyTheme, getStoredTheme } from "./utils/theme";
import { applyFont, getStoredFont, applyScale, getStoredScale } from "./utils/appearance";
import { PrivacyProvider } from "./PrivacyContext";
import { PerfUnitProvider } from "./PerfUnitContext";
import "./App.css";

// Apply theme + appearance before first paint
applyTheme(getStoredTheme());
applyFont(getStoredFont());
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
  const [modalOpen, setModalOpen] = useState(false);
  const { accounts, properties, currency, reload } = useAppData();

  return (
    <>
      <Routes>
        <Route element={<AppShell onAddClick={() => setModalOpen(true)} />}>
          <Route index element={<DashboardPage />} />
          <Route path="/investissements" element={<InvestissementsPage />} />
          <Route path="/livrets" element={<LivretsPage />} />
          <Route path="/immobilier" element={<ImmobilierPage />} />
          <Route path="/comptes/:accountId" element={<ComptesDetailPage />} />
          <Route path="/objectifs" element={<ObjectifsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          {/* Redirects for old/stale paths */}
          <Route path="/badges" element={<Navigate to="/objectifs" replace />} />
          <Route path="/patrimoine" element={<Navigate to="/immobilier" replace />} />
          <Route path="/comptes" element={<Navigate to="/investissements" replace />} />
          <Route path="/portfolio" element={<Navigate to="/investissements" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <EntryFormModal open={modalOpen} onClose={() => setModalOpen(false)}>
        <TabbedForm
          accounts={accounts}
          properties={properties}
          currency={currency}
          onDataChanged={async (accountId) => {
            await reload(accountId);
            setModalOpen(false);
          }}
        />
      </EntryFormModal>
    </>
  );
}

function App() {
  const [milestoneMsg, setMilestoneMsg] = useState<string | null>(null);
  const [coinTrigger, setCoinTrigger] = useState(0);

  return (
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
            <AppShellRoutes />
          </PerfUnitProvider>
        </PrivacyProvider>
      </AppDataProvider>
    </BrowserRouter>
  );
}

export default App;
