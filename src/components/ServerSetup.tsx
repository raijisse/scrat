import { useState } from "react";
import { setPeer } from "../utils/peer";
import "./OnboardingWizard.css";

/** First-launch screen for the iOS thin-client: enter the Mac server URL +
 *  token. Reuses the existing peer config storage (scrat.peer); setPeer
 *  normalizes the URL to its origin. On save → onSaved() (reloads main.tsx,
 *  which then boots the remote invoke path). */
export function ServerSetup({ onSaved }: { onSaved: () => void }) {
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const u = url.trim();
    const t = token.trim();
    if (!u || !t) return;
    setPeer({ url: u, token: t });
    onSaved();
  };

  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card" role="dialog" aria-modal="true" aria-label="Configuration du serveur">
        <h1 className="onboarding-title">Connexion à ton Mac</h1>
        <p className="onboarding-lead">
          Scrat sur iPhone affiche les données de ton Mac. Renseigne l'adresse de
          ton serveur Scrat (via Tailscale) et son token.
        </p>
        <form onSubmit={submit}>
          <label className="form-field">
            <span className="form-label">URL du Mac</span>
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
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <div className="onboarding-actions">
            <button type="submit" className="onboarding-primary">Connecter</button>
          </div>
        </form>
      </div>
    </div>
  );
}
