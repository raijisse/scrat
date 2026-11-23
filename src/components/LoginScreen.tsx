import { useState, type ReactNode } from "react";
import { ScratMark } from "./shell/ShellIcon";
import { Field } from "./settings/Field";
import { Button } from "./ui";
import "./LoginScreen.css";

// Thème de l'écran de connexion : celui de l'app (initTheme, main.tsx) — le
// choix enregistré s'il existe, sinon le système en direct (« auto »).

/** Cadre commun des écrans d'avant l'app (connexion web, serveur de l'app) :
 *  fond à halo, carte flottante, marque Scrat. */
export function AuthFrame({ children, onSubmit, label }: { children: ReactNode; onSubmit: () => void; label: string }) {
  return (
    <main className="login">
      <form
        className="login-card"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <div className="login-brand">
          <ScratMark size={34} />
          <span className="login-wordmark">Scrat</span>
        </div>
        {children}
      </form>
    </main>
  );
}

/** Où trouver le code d'accès d'un serveur Scrat (le même texte partout). */
export function AccessCodeHelp() {
  return (
    <details className="login-help">
      <summary>Où trouver mon code d'accès ?</summary>
      <p>
        Au tout premier démarrage, le serveur l'affiche dans un lien « Première connexion ». Avec Docker :{" "}
        <code>docker compose logs scrat</code>. Il reste ensuite dans le fichier <code>config.json</code> du dossier de
        données, champ <code>web_token</code> : copie la valeur, sans les guillemets.
      </p>
    </details>
  );
}

interface Props {
  error?: string;
  onSubmit: (token: string) => void;
}

/**
 * Connexion à l'app web (accès par code). C'est le premier écran que voit
 * quelqu'un qui héberge Scrat lui-même : aux couleurs de l'app, clair ou
 * sombre, et il dit où trouver le code.
 */
export function LoginScreen({ error, onSubmit }: Props) {
  const [token, setToken] = useState("");
  const value = token.trim();

  return (
    <AuthFrame label="Connexion" onSubmit={() => value && onSubmit(value)}>
      <h1 className="login-title">Connexion</h1>
      <p className="login-lead">Ce navigateur gardera le code.</p>

      {error && (
        <p className="login-error" role="alert">
          {error}
        </p>
      )}

      <Field label="Code d'accès" htmlFor="login-token">
        <input
          id="login-token"
          name="token"
          type="password"
          className="fld-input"
          autoComplete="current-password"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          autoFocus
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </Field>

      <Button type="submit" variant="primary" size="lg" block className="login-submit" disabled={!value}>
        Se connecter
      </Button>

      <AccessCodeHelp />
    </AuthFrame>
  );
}
