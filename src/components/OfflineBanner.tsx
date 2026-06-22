import { useOffline } from "../utils/offline";
import "./OfflineBanner.css";

/** App-wide banner shown when the Mac server is unreachable: the iOS app is in
 *  read-only mode on the last known data. */
export function OfflineBanner() {
  const offline = useOffline();
  if (!offline) return null;
  return (
    <div className="offline-banner" role="status">
      Hors-ligne — lecture seule. Dernières données connues.
    </div>
  );
}
