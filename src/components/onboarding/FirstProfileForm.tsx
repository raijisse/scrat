import { useState } from "react";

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

/** Premier lancement : le prénom de la personne (obligatoire) et, en option,
 *  celui de son/sa conjoint·e — chacun aura son propre profil. Composant
 *  autonome (aucun accès au contexte) : le parent crée les profils. Réutilise
 *  les classes de l'onboarding pour rester re-stylable avec lui. */
export function FirstProfileForm({ busy = false, error, submitLabel, onSubmit }: Props) {
  const [name, setName] = useState("");
  const [withPartner, setWithPartner] = useState(false);
  const [partner, setPartner] = useState("");
  const canSubmit = name.trim().length > 0 && !(withPartner && partner.trim().length === 0) && !busy;

  return (
    <form
      className="onboarding-profile-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) onSubmit({ name: name.trim(), partner: withPartner ? partner.trim() : "" });
      }}
    >
      <label className="onboarding-field">
        <span>Comment t'appelles-tu ?</span>
        <input
          className="form-input"
          type="text"
          autoComplete="given-name"
          maxLength={60}
          placeholder="Ton prénom"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
      </label>
      <label className="onboarding-checkbox">
        <input type="checkbox" checked={withPartner} onChange={(e) => setWithPartner(e.target.checked)} />
        <span>Je suis aussi le patrimoine de mon/ma conjoint·e (un profil chacun)</span>
      </label>
      {withPartner && (
        <label className="onboarding-field">
          <span>Prénom du/de la conjoint·e</span>
          <input
            className="form-input"
            type="text"
            maxLength={60}
            value={partner}
            onChange={(e) => setPartner(e.target.value)}
          />
        </label>
      )}
      {error && <p className="onboarding-error" role="alert">{error}</p>}
      <div className="onboarding-actions">
        <button type="submit" className="onboarding-primary" disabled={!canSubmit}>{submitLabel}</button>
      </div>
    </form>
  );
}
