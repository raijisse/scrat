import "./OfflineNoData.css";

interface Props {
  onRetry: () => void;
}

/** Écran de secours du thin-client iOS : le Mac est injoignable ET aucun
 *  instantané n'est en cache (1re ouverture, ou cache effacé). On évite ainsi
 *  un dashboard vide trompeur — on explique et on propose de réessayer. */
export function OfflineNoData({ onRetry }: Props) {
  return (
    <div className="offline-nodata">
      <div className="offline-nodata-card">
        <div className="offline-nodata-dot" aria-hidden="true" />
        <h2 className="offline-nodata-title">Mac injoignable</h2>
        <p className="offline-nodata-text">
          Aucune donnée en cache sur cet appareil. Connecte-toi au Mac (Tailscale
          activé, Mac allumé), puis réessaie.
        </p>
        <button type="button" className="offline-nodata-btn" onClick={onRetry}>
          Réessayer
        </button>
      </div>
    </div>
  );
}
