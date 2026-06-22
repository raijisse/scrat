import { useAppData } from "../AppDataContext";
import { OnboardingWizard } from "./OnboardingWizard";
import { SyncPrompt } from "./SyncPrompt";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone, isTourDone } from "../utils/onboarding";
import { useTour } from "./tour/TourProvider";
import { getPeer } from "../utils/peer";
import { isIOS } from "../platform";

/** First-run gate.
 *  - Device configured for sync (a peer is set) with no real data → SyncPrompt
 *    (don't seed/run the demo: it would propagate back via sync — cf.
 *    docs/architecture.md, invariant #2).
 *  - Fresh install (no peer) on the untouched seeded demo → the onboarding wizard.
 *  - Otherwise → nothing. */
export function OnboardingGate() {
  const { accounts, entries, allPositions, ultimateTarget, currentProfile, reload } = useAppData();
  const tour = useTour();
  // iOS thin-client : les données viennent du Mac. Pas d'onboarding démo ni de
  // SyncPrompt (la sync disparaît en Ph3 ; voir docs/architecture.md).
  if (isIOS) return null;
  if (isOnboardingDone(currentProfile)) return null;

  const untouchedDemo = isUntouchedDemo(accounts, entries, allPositions, ultimateTarget);

  // A peer is configured → this device mirrors the Mac. If it has only the
  // auto-seeded demo (or nothing yet), invite to sync instead of onboarding.
  if (getPeer() && (untouchedDemo || accounts.length === 0)) {
    return <SyncPrompt onDismiss={() => { markOnboardingDone(currentProfile); reload(); }} />;
  }

  if (!untouchedDemo) return null;
  return (
    <OnboardingWizard
      onDone={() => {
        markOnboardingDone(currentProfile);
        reload();
        if (!isTourDone(currentProfile)) tour.start(currentProfile);
      }}
    />
  );
}
