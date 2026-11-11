import { useState } from "react";
import { migrateLegacyTheme, type Theme } from "../utils/theme";
import "./LoginScreen.css";

/**
 * Thème de l'écran de connexion : celui déjà choisi dans l'app s'il existe,
 * sinon celui du système. C'est le premier écran d'une installation neuve, il
 * n'a encore aucun réglage à lire.
 */
export function loginTheme(stored: string | null, prefersDark: boolean): Theme {
  if (stored) return migrateLegacyTheme(stored);
  return prefersDark ? "geek" : "halo";
}

interface Props {
  error?: string;
  onSubmit: (token: string) => void;
}

/**
 * Connexion à l'app web (accès par code). Remplace un écran en styles inline de
 * l'ancienne charte néon, sans thème clair ni aide : c'est pourtant le premier
 * écran que voit quelqu'un qui héberge Scrat lui-même.
 */
export function LoginScreen({ error, onSubmit }: Props) {
  const [token, setToken] = useState("");
  const value = token.trim();

  return (
    <main className="login">
      <form
        className="login-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onSubmit(value);
        }}
      >
        <div className="login-brand">
          <span className="login-mark" aria-hidden="true">
            <svg viewBox="0 0 96 96" width="100%" height="100%">
              <defs>
                <linearGradient id="loginMarkGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#a78bfa" />
                  <stop offset="0.5" stopColor="#8b5cf6" />
                  <stop offset="1" stopColor="#6d28d9" />
                </linearGradient>
              </defs>
              <rect width="96" height="96" rx="22" fill="url(#loginMarkGrad)" />
              <g fill="none" stroke="#ffffff" strokeLinejoin="round">
                <path d="M48 26 L70 70 L26 70 Z" strokeWidth="6.5" />
                <path d="M48 41 L61 67 L35 67 Z" strokeWidth="6" />
              </g>
              <path d="M48 54 L55 65 L41 65 Z" fill="#ffffff" stroke="#ffffff" strokeWidth="4" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="login-wordmark">Scrat</span>
        </div>

        <h1 className="login-title">Connexion</h1>
        <p className="login-lead">Saisis le code d'accès de ton serveur Scrat.</p>

        {error && <p className="login-error" role="alert">{error}</p>}

        <label className="login-label" htmlFor="login-token">Code d'accès</label>
        <input
          id="login-token"
          name="token"
          type="password"
          className="login-input"
          autoComplete="current-password"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          autoFocus
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />

        <button type="submit" className="btn-primary login-submit" disabled={!value}>
          Se connecter
        </button>

        <details className="login-help">
          <summary>Où trouver mon code d'accès ?</summary>
          <p>
            Le serveur Scrat le crée à son premier démarrage et l'enregistre dans le
            fichier <code>config.json</code> de son dossier de données, champ{" "}
            <code>web_token</code>. Ouvre ce fichier sur la machine qui héberge Scrat
            et copie la valeur, sans les guillemets.
          </p>
        </details>
      </form>
    </main>
  );
}
