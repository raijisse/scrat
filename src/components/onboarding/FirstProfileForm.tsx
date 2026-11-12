import { useState } from "react";
import { Button } from "../ui";
import { Check, Field } from "../settings/Field";

export interface FirstProfileValues {
  name: string;
  /** Prénom du/de la conjoint·e, "" si la personne suit son patrimoine seule. */
  partner: string;
}

interface Props {
  busy?: boolean;
  error?: string | null;
  submitLabel: string;
  onSubmit: (values: FirstProfileValues) => void;
}

/** Premier lancement : le prénom de la personne (obligatoire) puis, en option,
 *  celui de son/sa conjoint·e — chacun aura son propre profil. Composant
 *  autonome (aucun accès au contexte) : le parent crée les profils. */
export function FirstProfileForm({ busy = false, error, submitLabel, onSubmit }: Props) {
  const [name, setName] = useState("");
  const [withPartner, setWithPartner] = useState(false);
  const [partner, setPartner] = useState("");
  const canSubmit = name.trim().length > 0 && !(withPartner && partner.trim().length === 0) && !busy;

  return (
    <form
      className="ob-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) onSubmit({ name: name.trim(), partner: withPartner ? partner.trim() : "" });
      }}
    >
      <Field label="Comment t'appelles-tu ?" htmlFor="ob-name">
        <input
          id="ob-name"
          className="fld-input"
          type="text"
          autoComplete="given-name"
          maxLength={60}
          placeholder="Ton prénom"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
      </Field>
      <Check
        checked={withPartner}
        onChange={setWithPartner}
        hint="Vous verrez chacun vos comptes, et le foyer les additionnera."
      >
        Je suis aussi le patrimoine de mon/ma conjoint·e (un profil chacun)
      </Check>
      {withPartner && (
        <Field label="Prénom du/de la conjoint·e" htmlFor="ob-partner">
          <input id="ob-partner" className="fld-input" type="text" maxLength={60} value={partner} onChange={(e) => setPartner(e.target.value)} />
        </Field>
      )}
      {error && <p className="fld-error" role="alert">{error}</p>}
      <div className="ob-actions">
        <Button type="submit" variant="primary" size="lg" disabled={!canSubmit}>{submitLabel}</Button>
      </div>
    </form>
  );
}
