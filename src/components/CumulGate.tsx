import type { ReactNode } from "react";
import { useAppData } from "../AppDataContext";
import "./CumulGate.css";

/** Garde des pages propres à un seul profil (fiche de compte, objectifs,
 *  point, réglages) : en vue cumulée on n'y entre pas, on propose de revenir. */
export function CumulGate({ children }: { children: ReactNode }) {
  const { isCumul, exitCumul, profiles, currentProfile } = useAppData();
  if (!isCumul) return <>{children}</>;
  const name = profiles.find((p) => p.id === currentProfile)?.name ?? currentProfile;
  return (
    <div className="cumul-gate">
      <p>Vue cumulée — sélectionne un seul profil pour accéder à cette page</p>
      <button type="button" className="cumul-gate-btn" onClick={exitCumul}>
        Revenir à {name}
      </button>
    </div>
  );
}
