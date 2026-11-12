import { OfflineBanner } from "./OfflineBanner";
import { CumulBanner } from "./CumulBanner";
import { useIsReader } from "../utils/access";
import { DemoBanner } from "../demo/DemoBanner";
import { IS_DEMO } from "../demo/mode";
import "./StatusBanners.css";

/** Ouvert par un lien de partage : tout est en lecture seule. */
export function ReaderBanner() {
  const reader = useIsReader();
  if (!reader) return null;
  return (
    <div className="offline-banner offline-banner--reader" role="status">
      <span className="offline-banner-dot" aria-hidden="true" />
      <span>Lien de partage — lecture seule</span>
    </div>
  );
}

/** Bandeaux d'état empilés dans UN seul conteneur collant : deux bandeaux
 *  chacun en `sticky; top: 0` se recouvraient au défilement (le cumul
 *  masquait le hors-ligne). */
export function StatusBanners() {
  return (
    <div className="status-banners">
      <ReaderBanner />
      {IS_DEMO && <DemoBanner />}
      <OfflineBanner />
      <CumulBanner />
    </div>
  );
}
