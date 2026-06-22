import { useNavigate } from "react-router-dom";
import "./OnboardingWizard.css";

/** Shown on a device configured for sync (a peer is set) that has no real data yet —
 *  e.g. a freshly-installed second device. We do NOT run the demo onboarding here:
 *  seeded demo data would propagate back through sync and pollute the shared store
 *  (see docs/architecture.md, invariant #2). Instead we invite the user to sync. */
export function SyncPrompt({ onDismiss }: { onDismiss: () => void }) {
  const navigate = useNavigate();
  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card" role="dialog" aria-modal="true" aria-label="Synchronisation">
        <h1 className="onboarding-title">Synchronise tes données</h1>
        <p className="onboarding-lead">
          Cet appareil est configuré pour se synchroniser avec ton serveur Scrat.
          Lance une synchronisation pour récupérer tes comptes et ton patrimoine.
        </p>
        <div className="onboarding-actions">
          <button className="onboarding-secondary" onClick={onDismiss}>Plus tard</button>
          <button
            className="onboarding-primary"
            onClick={() => { onDismiss(); navigate("/settings"); }}
          >
            Aller à la synchronisation
          </button>
        </div>
      </div>
    </div>
  );
}
