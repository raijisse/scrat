import { useId, useState } from "react";
import { clearPeer, getPeer, setPeer } from "../utils/peer";
import { AccessCodeHelp, AuthFrame } from "./LoginScreen";
import { Field } from "./settings/Field";
import { Button, Sheet } from "./ui";

interface Props {
  /** Boot-gate mode: called after a successful save (main.tsx reloads). */
  onSaved?: () => void;
  /** Modal mode: reconfigure the backend from the running app
   *  (menu natif « Serveur… », Réglages › Serveur). */
  asModal?: boolean;
  onClose?: () => void;
}

/** Connexion de l'app (Mac, iPhone) à un serveur Scrat. Deux usages :
 *  - premier lancement (`onSaved`) : plein écran, comme la connexion web ;
 *  - feuille (`asModal`) : changer de serveur depuis l'app, avec le serveur
 *    actuel et une réinitialisation.
 *  La config vit dans scrat.peer ; setPeer réduit l'adresse à son origine. */
export function ServerSetup({ onSaved, asModal, onClose }: Props) {
  const current = getPeer();
  const uid = useId();
  const [url, setUrl] = useState(current?.url ?? "");
  const [token, setToken] = useState(current?.token ?? "");
  const [showToken, setShowToken] = useState(false);
  const ready = url.trim() !== "" && token.trim() !== "";

  const submit = () => {
    if (!ready) return;
    setPeer({ url: url.trim(), token: token.trim() });
    if (asModal) location.reload();
    else onSaved?.();
  };

  const reset = () => {
    clearPeer();
    location.reload();
  };

  const fields = (
    <>
      <Field
        label="Adresse du serveur"
        htmlFor={`${uid}-url`}
        hint="Celle que tu ouvres dans le navigateur pour accéder à Scrat, avec https://."
      >
        <input
          id={`${uid}-url`}
          className="fld-input"
          type="url"
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://scrat.example.org"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      <Field label="Code d'accès" htmlFor={`${uid}-token`}>
        <input
          id={`${uid}-token`}
          className="fld-input"
          type={showToken ? "text" : "password"}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </Field>
      <button type="button" className="ui-link login-reveal" onClick={() => setShowToken((v) => !v)}>
        {showToken ? "Masquer le code" : "Afficher le code"}
      </button>
      <AccessCodeHelp />
    </>
  );

  if (asModal) {
    const formId = `${uid}-form`;
    return (
      <Sheet
        open
        onClose={() => onClose?.()}
        title="Serveur"
        description={<>Serveur actuel : <strong>{current?.url ?? "non configuré"}</strong></>}
        footer={
          <>
            <Button variant="ghost" onClick={reset}>Réinitialiser</Button>
            <Button variant="secondary" onClick={() => onClose?.()}>Annuler</Button>
            <Button variant="primary" type="submit" form={formId} disabled={!ready}>Utiliser ce serveur</Button>
          </>
        }
      >
        <form
          id={formId}
          className="login-sheet-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {fields}
        </form>
      </Sheet>
    );
  }

  return (
    <AuthFrame label="Connexion au serveur" onSubmit={submit}>
      <h1 className="login-title">Connexion au serveur</h1>
      <p className="login-lead">Scrat affiche les données de ton serveur Scrat. Renseigne son adresse et ton code d'accès.</p>
      {fields}
      <Button type="submit" variant="primary" size="lg" block className="login-submit" disabled={!ready}>
        Connecter
      </Button>
    </AuthFrame>
  );
}
