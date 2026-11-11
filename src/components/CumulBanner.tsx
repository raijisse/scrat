import { useState } from "react";
import { useAppData } from "../AppDataContext";
import { useOffline } from "../utils/offline";
import "./CumulBanner.css";

/** Bandeau du foyer INCOMPLET : un membre dont les données n'ont pas pu être
 *  lues (« hors ligne » seulement si le serveur est réellement injoignable),
 *  ou refusé pour une autre devise. Le foyer lui-même est une vue normale :
 *  plus de bandeau « lecture seule » (les écritures proposent de choisir le
 *  profil, cf. useWriteProfile). */
export function CumulBanner() {
  const { isCumul, foyerMissing = [], foyerError = null, profiles } = useAppData();
  const offline = useOffline();
  // Fermeture locale de l'erreur : revient si le message change.
  const [dismissed, setDismissed] = useState<string | null>(null);

  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  const showMissing = isCumul && foyerMissing.length > 0;
  const showError = !!foyerError && dismissed !== foyerError;
  if (!showMissing && !showError) return null;

  return (
    <div className="cumul-banner" role="status">
      {showMissing && (
        <span className="cumul-banner-text">
          Foyer incomplet : données de {foyerMissing.map(name).join(", ")} indisponibles{offline ? " hors ligne" : ""}
        </span>
      )}
      {showError && (
        <span className="cumul-banner-error">
          {foyerError}
          <button
            type="button"
            className="cumul-banner-close"
            aria-label="Fermer"
            onClick={() => setDismissed(foyerError)}
          >
            ×
          </button>
        </span>
      )}
    </div>
  );
}
