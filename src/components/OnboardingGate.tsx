import { useAppData } from "../AppDataContext";
import { OnboardingWizard } from "./OnboardingWizard";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone, isTourDone } from "../utils/onboarding";
import { useTour } from "./tour/TourProvider";
import { isIOS } from "../platform";

/** First-run gate.
 *  - Fresh install on the untouched seeded demo → the onboarding wizard.
 *  - Otherwise → nothing. */
export function OnboardingGate() {
  const { accounts, entries, allPositions, ultimateTarget, currentProfile, reload } = useAppData();
  const tour = useTour();
  // iOS thin-client : les données viennent du Mac. Pas d'onboarding démo.
  if (isIOS) return null;
  if (isOnboardingDone(currentProfile)) return null;

  const untouchedDemo = isUntouchedDemo(accounts, entries, allPositions, ultimateTarget);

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
