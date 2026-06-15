import { useAppData } from "../AppDataContext";
import { OnboardingWizard } from "./OnboardingWizard";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone, isTourDone } from "../utils/onboarding";
import { useTour } from "./tour/TourProvider";

/** Renders the first-run wizard only for an untouched-demo profile that hasn't
 *  completed/skipped onboarding. Returns null otherwise. */
export function OnboardingGate() {
  const { accounts, entries, allPositions, ultimateTarget, currentProfile, reload } = useAppData();
  const tour = useTour();
  if (isOnboardingDone(currentProfile)) return null;
  if (!isUntouchedDemo(accounts, entries, allPositions, ultimateTarget)) return null;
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
