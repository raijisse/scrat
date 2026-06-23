import { useOffline } from "../utils/offline";
import "./OfflineBanner.css";

/** App-wide banner shown when the Mac server is unreachable: read-only on the
 *  last known data. */
export function OfflineBanner() {
  const offline = useOffline();
  if (!offline) return null;
  return (
    <div className="offline-banner" role="status">
      <span className="offline-banner-dot" aria-hidden="true" />
      <span>Hors-ligne — lecture seule</span>
    </div>
  );
}
