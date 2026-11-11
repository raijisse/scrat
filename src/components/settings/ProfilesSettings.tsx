import { useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import "./settings-panels.css";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Réglages › Profils : renommer (nom affiché, jamais l'id), supprimer (le
 *  serveur déplace le dossier dans une corbeille datée, refuse le dernier
 *  profil) et ajouter. Composant autonome, monté tel quel dans SettingsPage ;
 *  classes `settings-*` partagées + `profiles-*` locales pour le re-style. */
export function ProfilesSettings() {
  // Defaults: tolerate partial contexts (tests, future shells).
  const { profiles = [], currentProfile = "", households = [], refreshProfiles, addProfile } = useAppData();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [addName, setAddName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveRename = (id: string) => run(async () => {
    await invoke("rename_profile", { profileId: id, name: newName.trim() });
    setRenaming(null);
    await refreshProfiles();
  });

  const confirmDelete = (id: string, name: string) => run(async () => {
    const res = await invoke<{ deleted: string; trash: string }>("delete_profile", { profileId: id });
    setDeleting(null);
    setConfirmText("");
    setNotice(`« ${name} » a été retiré. Ses données sont conservées sur le serveur dans ${res?.trash ?? "la corbeille (_trash)"}.`);
    await refreshProfiles();
  });

  const add = () => run(async () => {
    await addProfile(addName.trim());
    setAddName("");
  });

  const deletable = profiles.length > 1;

  return (
    <section className="settings-card profiles-settings" aria-labelledby="profiles-settings-title">
      <h2 className="settings-section-title" id="profiles-settings-title">Profils</h2>
      <ul className="profiles-list">
        {profiles.map((p) => {
          const inHousehold = households.some((h) => h.declarants.some((d) => d.profile_id === p.id));
          return (
            <li key={p.id} className="profiles-row" data-testid={`profile-row-${p.id}`}>
              <div className="settings-row">
                <span className="profiles-name">
                  <span className="profiles-dot" style={{ background: p.color }} aria-hidden />
                  <span>{p.name}</span>
                  {p.id === currentProfile && <span className="profiles-badge">ouvert</span>}
                </span>
                <span className="profiles-actions">
                  <button
                    type="button" className="settings-seg" disabled={busy}
                    onClick={() => { setRenaming(p.id); setNewName(p.name); setDeleting(null); }}
                  >
                    Renommer
                  </button>
                  <button
                    type="button" className="settings-seg profiles-danger" disabled={busy || !deletable}
                    title={deletable ? undefined : "Impossible de supprimer le dernier profil"}
                    onClick={() => { setDeleting(p.id); setConfirmText(""); setRenaming(null); }}
                  >
                    Supprimer
                  </button>
                </span>
              </div>

              {renaming === p.id && (
                <form className="profiles-panel" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) saveRename(p.id); }}>
                  <label className="profiles-field">
                    <span>Nouveau nom</span>
                    <input className="form-input" type="text" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
                  </label>
                  <span className="profiles-actions">
                    <button type="submit" className="settings-seg settings-seg-on" disabled={busy || !newName.trim()}>Enregistrer</button>
                    <button type="button" className="settings-seg" onClick={() => setRenaming(null)}>Annuler</button>
                  </span>
                  <p className="settings-hint">Seul le nom affiché change : les données et l'identifiant du profil restent les mêmes.</p>
                </form>
              )}

              {deleting === p.id && (
                <form
                  className="profiles-panel profiles-panel-danger"
                  onSubmit={(e) => { e.preventDefault(); if (confirmText.trim() === p.name) confirmDelete(p.id, p.name); }}
                >
                  <p className="profiles-warning">
                    Supprimer le profil « {p.name} » le retire de Scrat sur tous les appareils.
                    Rien n'est effacé : son dossier est déplacé dans la corbeille du serveur (<code>_trash/</code>),
                    d'où il peut être restauré à la main.
                  </p>
                  {inHousehold && (
                    <p className="profiles-warning">
                      Ce profil fait partie d'un foyer fiscal : pense à modifier le foyer ensuite.
                    </p>
                  )}
                  <label className="profiles-field">
                    <span>Tape « {p.name} » pour confirmer</span>
                    <input className="form-input" type="text" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoFocus autoComplete="off" />
                  </label>
                  <span className="profiles-actions">
                    <button type="submit" className="settings-seg profiles-danger" disabled={busy || confirmText.trim() !== p.name}>
                      Confirmer la suppression
                    </button>
                    <button type="button" className="settings-seg" onClick={() => setDeleting(null)}>Annuler</button>
                  </span>
                </form>
              )}
            </li>
          );
        })}
      </ul>

      <form className="settings-row profiles-add" onSubmit={(e) => { e.preventDefault(); if (addName.trim()) add(); }}>
        <label className="settings-label" htmlFor="profiles-add-input">Ajouter un profil</label>
        <span className="profiles-actions">
          <input
            id="profiles-add-input" className="form-input" type="text" maxLength={60} placeholder="Prénom"
            value={addName} onChange={(e) => setAddName(e.target.value)}
          />
          <button type="submit" className="settings-seg" disabled={busy || !addName.trim()}>Ajouter</button>
        </span>
      </form>
      <p className="settings-hint">Chaque profil a ses propres comptes. Le cumul du foyer se fait depuis la barre latérale.</p>
      {error && <p className="settings-hint settings-hint-error" role="alert">{error}</p>}
      {notice && <p className="settings-hint settings-hint-ok" role="status">{notice}</p>}
    </section>
  );
}
