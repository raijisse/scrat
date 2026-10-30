import { useState } from "react";
import { useAppData } from "../AppDataContext";
import { useOffline } from "../utils/offline";
import "./CumulBanner.css";

/** Bandeau de la vue cumulée : qui est cumulé, lecture seule, sortie en un clic.
 *  Affiche aussi les profils indisponibles (« hors ligne » seulement si le
 *  serveur est réellement injoignable, sinon erreur HTTP) et le dernier refus de
 *  cumul (devise différente) — ce dernier peut apparaître seul si le cumul est
 *  retombé à un profil. */
export function CumulBanner() {
  const { isCumul, cumulProfiles, cumulMissing, cumulError, profiles, currentProfile, exitCumul } = useAppData();
  const offline = useOffline();
  // Fermeture locale de l'erreur : revient si le message change.
  const [dismissed, setDismissed] = useState<string | null>(null);

  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  const showError = !!cumulError && dismissed !== cumulError;
  if (!isCumul && !showError) return null;

  return (
    <div className="cumul-banner" role="status">
      {isCumul && (
        <>
          <span className="cumul-banner-text">
            {cumulProfiles.map(name).join(" + ")} · vue cumulée, lecture seule
            {cumulMissing.length > 0 && ` · données de ${cumulMissing.map(name).join(", ")} indisponibles${offline ? " hors ligne" : ""}`}
          </span>
          <button type="button" className="cumul-banner-btn" onClick={exitCumul}>
            Revenir à {name(currentProfile)}
          </button>
        </>
      )}
      {showError && (
        <span className="cumul-banner-error">
          {cumulError}
          <button
            type="button"
            className="cumul-banner-close"
            aria-label="Fermer"
            onClick={() => setDismissed(cumulError)}
          >
            ×
          </button>
        </span>
      )}
    </div>
  );
}
