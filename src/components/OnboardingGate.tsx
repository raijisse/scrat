import { useAppData } from "../AppDataContext";
import { OnboardingWizard } from "./OnboardingWizard";
import { isUntouchedDemo, isOnboardingDone, markOnboardingDone } from "../utils/onboarding";

/** Renders the first-run wizard only for an untouched-demo profile that hasn't
 *  completed/skipped onboarding. Returns null otherwise. */
export function OnboardingGate() {
  const { accounts, entries, allPositions, ultimateTarget, currentProfile, reload } = useAppData();
  if (isOnboardingDone(currentProfile)) return null;
  if (!isUntouchedDemo(accounts, entries, allPositions, ultimateTarget)) return null;
  return <OnboardingWizard onDone={() => { markOnboardingDone(currentProfile); reload(); }} />;
}
