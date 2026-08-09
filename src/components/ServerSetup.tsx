import { useState } from "react";
import { clearPeer, getPeer, setPeer } from "../utils/peer";
import "./OnboardingWizard.css";

interface Props {
  /** Boot-gate mode: called after a successful save (main.tsx reloads). */
  onSaved?: () => void;
  /** Modal mode: reconfigure the backend from the running desktop app
   *  (opened via the native "Serveur…" menu item, see App.tsx). */
  asModal?: boolean;
  onClose?: () => void;
}

/** Server connection form. Two uses:
 *  - Boot-gate (default, `onSaved` prop): full-screen first-launch screen for
 *    the iOS thin-client, enter the Mac server URL + token.
 *  - Modal (`asModal`): reconfigure the backend from inside the running
 *    desktop app, with the current backend shown + a reset action.
 *  Reuses the existing peer config storage (scrat.peer); setPeer normalizes
 *  the URL to its origin. */
export function ServerSetup({ onSaved, asModal, onClose }: Props) {
  const current = getPeer();
  const [url, setUrl] = useState(current?.url ?? "");
  const [token, setToken] = useState(current?.token ?? "");
  const [showToken, setShowToken] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const u = url.trim();
    const t = token.trim();
    if (!u || !t) return;
    setPeer({ url: u, token: t });
    if (asModal) {
      location.reload();
    } else {
      onSaved?.();
    }
  };

  const reset = () => {
    clearPeer();
    location.reload();
  };

  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card" role="dialog" aria-modal="true" aria-label="Configuration du serveur">
        <h1 className="onboarding-title">{asModal ? "Connexion au serveur" : "Connexion à ton Mac"}</h1>
        {asModal ? (
          <p className="onboarding-lead">
            Serveur actuel : <strong>{getPeer()?.url ?? "non configuré"}</strong>
          </p>
        ) : (
          <p className="onboarding-lead">
            Scrat sur iPhone affiche les données de ton Mac. Renseigne l'adresse de
            ton serveur Scrat (via Tailscale) et son token.
          </p>
        )}
        <form onSubmit={submit}>
          <label className="form-field">
            <span className="form-label">URL du serveur</span>
            <input
              className="form-input"
              type="text"
              placeholder="https://mac.tail.ts.net"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span className="form-label">Token</span>
            <input
              className="form-input"
              type={showToken ? "text" : "password"}
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <button
            type="button"
            onClick={() => setShowToken((v) => !v)}
            style={{ alignSelf: "flex-start", marginTop: "-4px", marginBottom: "8px", fontSize: "0.75em", background: "none", border: "none", color: "var(--accent, #7c6cff)", cursor: "pointer", textDecoration: "underline" }}
          >
            {showToken ? "Masquer le token" : "Afficher le token"}
          </button>
          <div className="onboarding-actions">
            {asModal && (
              <>
                <button type="button" className="onboarding-secondary" onClick={onClose}>Annuler</button>
                <button type="button" className="onboarding-secondary" onClick={reset}>Réinitialiser</button>
              </>
            )}
            <button type="submit" className="onboarding-primary">
              {asModal ? "Utiliser ce serveur" : "Connecter"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
