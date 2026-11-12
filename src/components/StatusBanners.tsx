import { OfflineBanner } from "./OfflineBanner";
import { CumulBanner } from "./CumulBanner";
import { DemoBanner } from "../demo/DemoBanner";
import { IS_DEMO } from "../demo/mode";
import "./StatusBanners.css";

/** Bandeaux d'état empilés dans UN seul conteneur collant : deux bandeaux
 *  chacun en `sticky; top: 0` se recouvraient au défilement (le cumul
 *  masquait le hors-ligne). */
export function StatusBanners() {
  return (
    <div className="status-banners">
      {IS_DEMO && <DemoBanner />}
      <OfflineBanner />
      <CumulBanner />
    </div>
  );
}
