import { useEffect, useState } from "react";
import { useAppData } from "../AppDataContext";
import { OnboardingWizard } from "./OnboardingWizard";
import { isBlankProfile, isOnboardingDone, markOnboardingDone, isTourDone } from "../utils/onboarding";
import { useTour } from "./tour/TourProvider";
import { isIOS } from "../platform";

/** First-run gate.
 *  - Fresh install (no profile at all) → the wizard, which asks for a first name.
 *  - A blank profile (no account, entry, position, property nor objective)
 *    whose onboarding is not done on this device → the wizard.
 *  - Otherwise → nothing.
 *  Once opened, the wizard stays mounted until it is finished, even while the
 *  data reloads underneath (profile creation, accounts added). */
export function OnboardingGate() {
  const {
    accounts, entries, allPositions, properties, ultimateTarget,
    profiles, profilesLoaded, currentProfile, loadedProfile, isCumul, reload,
  } = useAppData();
  const tour = useTour();
  const [open, setOpen] = useState(false);

  const noProfile = profilesLoaded && profiles.length === 0;
  const blankLoaded = !!currentProfile
    && loadedProfile === currentProfile
    && !isCumul
    && !isOnboardingDone(currentProfile)
    && isBlankProfile(accounts, entries, allPositions, ultimateTarget, properties);
  // iOS thin-client : les données viennent du serveur, pas d'onboarding local.
  const shouldOpen = !isIOS && (noProfile || blankLoaded);

  useEffect(() => {
    if (shouldOpen) setOpen(true);
  }, [shouldOpen]);

  if (isIOS || !(open || shouldOpen)) return null;
  return (
    <OnboardingWizard
      needsProfile={noProfile}
      onDone={() => {
        setOpen(false);
        if (currentProfile) markOnboardingDone(currentProfile);
        reload();
        if (!isTourDone()) tour.start(currentProfile);
      }}
    />
  );
}
