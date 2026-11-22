import { useEffect, useRef } from "react";
import { useAppData } from "../AppDataContext";
import { invoke } from "../invoke-adapter";
import { splitScopedId, useWriteProfile } from "../ScopeContext";
import { loadMigrated, loadOverrides, markMigrated, planLegacyUploads, tickerZoneKey, type Holding } from "./geoOverrides";

/**
 * Reprend sur le serveur les zones géographiques saisies sur cet appareil
 * avant qu'elles n'y soient stockées : une fois par profil qui détient le
 * ticker, sans écraser des zones déjà enregistrées. Rien hors ligne ni en
 * lecture seule ; un échec se retente au chargement suivant.
 */
export function useLegacyZoneMigration(): void {
  const app = useAppData();
  const write = useWriteProfile();
  const running = useRef(false);
  const { portfolios, tickerZones, isCumul, loadedProfile, everLoaded, reload } = app;

  useEffect(() => {
    if (!everLoaded || write.blocked || running.current) return;
    const legacy = loadOverrides();
    if (Object.keys(legacy).length === 0) return;
    const holdings: Holding[] = [];
    for (const [accountId, portfolio] of Object.entries(portfolios)) {
      const profileId = isCumul ? splitScopedId(accountId)?.profileId : loadedProfile;
      if (!profileId) continue;
      for (const line of portfolio.lines) {
        const ticker = line.position.ticker;
        holdings.push({ profileId, ticker, key: tickerZoneKey(isCumul, profileId, ticker) });
      }
    }
    const plan = planLegacyUploads(holdings, tickerZones, legacy, loadMigrated());
    if (plan.settled.length === 0) return;
    running.current = true;
    void (async () => {
      try {
        for (const u of plan.uploads) {
          await invoke("set_ticker_zones", { profileId: u.profileId, ticker: u.ticker, zones: u.zones });
        }
        markMigrated(plan.settled);
        if (plan.uploads.length > 0) await reload();
      } catch (e) {
        console.warn("[scrat] reprise des zones géographiques : échec, nouvel essai au prochain chargement", e);
      } finally {
        running.current = false;
      }
    })();
  }, [portfolios, tickerZones, isCumul, loadedProfile, everLoaded, write.blocked, reload]);
}
