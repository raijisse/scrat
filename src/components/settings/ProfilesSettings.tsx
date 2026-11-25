import { useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { useOffline } from "../../utils/offline";
import { useDeviceOwner } from "../../utils/seenInsights";
import { Avatar, Button, Card, CardHeader, Chip, Field } from "../ui";
import { SettingRow } from "./SettingRow";
import "./settings-panels.css";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Réglages › Profils : renommer (nom affiché, jamais l'id), année de
 *  naissance (PER : plus de déduction à 70 ans), supprimer (le serveur déplace
 *  le dossier dans une corbeille datée, refuse le dernier profil) et ajouter.
 *  Les profils sont communs à l'instance : ces actions marchent aussi en vue
 *  foyer, chacune chez le profil de sa ligne. */
export function ProfilesSettings() {
  // Defaults: tolerate partial contexts (tests, future shells).
  const { profiles = [], currentProfile = "", households = [], refreshProfiles, createProfile, reload } = useAppData();
  const offline = useOffline();
  const { owner, setOwner } = useDeviceOwner();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [dating, setDating] = useState<string | null>(null);
  const [birthYear, setBirthYear] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [addName, setAddName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const locked = busy || offline;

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

  const thisYear = new Date().getFullYear();
  const parsedYear = /^\d{4}$/.test(birthYear.trim()) ? +birthYear.trim() : NaN;
  const yearValid = parsedYear >= 1900 && parsedYear <= thisYear;
  // L'âge change ce que le PER déduit : tout le calcul fiscal se relit.
  const saveBirthYear = (id: string, year: number | null) => run(async () => {
    await invoke("set_birth_year", { profileId: id, birthYear: year });
    setDating(null);
    await refreshProfiles();
    await reload?.();
  });

  const confirmDelete = (id: string, name: string) => run(async () => {
    const res = await invoke<{ deleted: string; trash: string }>("delete_profile", { profileId: id });
    setDeleting(null);
    setConfirmText("");
    setNotice(`« ${name} » a été retiré. Ses données sont conservées sur le serveur dans ${res?.trash ?? "la corbeille (_trash)"}.`);
    await refreshProfiles();
  });

  // Ajouter depuis les Réglages ne bascule pas sur le nouveau profil (vide) :
  // la mise en place puis l'accueil s'ouvraient, on quittait les Réglages.
  const add = () => run(async () => {
    const created = await createProfile(addName.trim(), { switchTo: false });
    setAddName("");
    setNotice(`« ${created.name} » ajouté. Ouvre son profil depuis le sélecteur, en haut à gauche, pour saisir ses comptes.`);
  });

  const deletable = profiles.length > 1;

  return (
    <Card aria-labelledby="profiles-settings-title">
      <CardHeader
        title={<span id="profiles-settings-title">Profils</span>}
      />
      <ul className="profiles-list">
        {profiles.map((p, i) => {
          const inHousehold = households.some((h) => h.declarants.some((d) => d.profile_id === p.id));
          return (
            <li key={p.id} className="profiles-row" data-testid={`profile-row-${p.id}`}>
              <div className="profiles-line">
                <span className="profiles-name">
                  <Avatar name={p.name} size={28} variant={i === 0 ? "solid" : "soft"} />
                  <span>{p.name}</span>
                  {p.birth_year != null && (
                    <span className="profiles-year num" aria-label={`né en ${p.birth_year}`}>
                      {p.birth_year}
                    </span>
                  )}
                  {p.id === currentProfile && (
                    <Chip variant="violet" size="sm">
                      ouvert
                    </Chip>
                  )}
                </span>
                <span className="profiles-actions">
                  <Button
                    variant="ghost"
                    disabled={locked}
                    onClick={() => { setRenaming(p.id); setNewName(p.name); setDeleting(null); setDating(null); }}
                  >
                    Renommer
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={locked}
                    onClick={() => { setDating(p.id); setBirthYear(p.birth_year != null ? String(p.birth_year) : ""); setRenaming(null); setDeleting(null); }}
                  >
                    Naissance
                  </Button>
                  <Button
                    variant="ghost"
                    className="profiles-danger"
                    disabled={locked || !deletable}
                    title={deletable ? undefined : "Impossible de supprimer le dernier profil"}
                    onClick={() => { setDeleting(p.id); setConfirmText(""); setRenaming(null); setDating(null); }}
                  >
                    Supprimer
                  </Button>
                </span>
              </div>

              {renaming === p.id && (
                <form className="set-panel" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) saveRename(p.id); }}>
                  <Field label="Nouveau nom" htmlFor={`rename-${p.id}`}>
                    <input id={`rename-${p.id}`} className="ui-input" type="text" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
                  </Field>
                  <span className="set-actions">
                    <Button type="submit" variant="primary" disabled={locked || !newName.trim()}>Enregistrer</Button>
                    <Button variant="ghost" onClick={() => setRenaming(null)}>Annuler</Button>
                  </span>
                </form>
              )}

              {dating === p.id && (
                <form className="set-panel" onSubmit={(e) => { e.preventDefault(); if (yearValid) saveBirthYear(p.id, parsedYear); }}>
                  <Field label="Année de naissance" htmlFor={`birth-${p.id}`}>
                    <input
                      id={`birth-${p.id}`} className="ui-input num profiles-year-input" type="text" inputMode="numeric"
                      maxLength={4} placeholder={String(thisYear - 40)} value={birthYear}
                      onChange={(e) => setBirthYear(e.target.value.replace(/\D/g, ""))} autoFocus
                      aria-invalid={birthYear.length === 4 && !yearValid ? true : undefined}
                    />
                  </Field>
                  <span className="set-actions">
                    <Button type="submit" variant="primary" disabled={locked || !yearValid}>Enregistrer</Button>
                    {p.birth_year != null && (
                      <Button variant="ghost" disabled={locked} onClick={() => saveBirthYear(p.id, null)}>Effacer</Button>
                    )}
                    <Button variant="ghost" onClick={() => setDating(null)}>Annuler</Button>
                  </span>
                </form>
              )}

              {deleting === p.id && (
                <form
                  className="set-panel set-panel--danger"
                  onSubmit={(e) => { e.preventDefault(); if (confirmText.trim() === p.name) confirmDelete(p.id, p.name); }}
                >
                  <p>
                    Supprimer le profil « {p.name} » le retire de Scrat sur tous les appareils. Rien n'est effacé : son
                    dossier est déplacé dans la corbeille du serveur (<code>_trash/</code>), d'où il peut être restauré à la main.
                  </p>
                  {inHousehold && <p>Ce profil fait partie d'un foyer fiscal : pense à modifier le foyer ensuite.</p>}
                  <Field label={`Tape « ${p.name} » pour confirmer`} htmlFor={`confirm-${p.id}`}>
                    <input id={`confirm-${p.id}`} className="ui-input" type="text" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoFocus autoComplete="off" />
                  </Field>
                  <span className="set-actions">
                    <Button type="submit" variant="danger" disabled={locked || confirmText.trim() !== p.name}>
                      Confirmer la suppression
                    </Button>
                    <Button variant="ghost" onClick={() => setDeleting(null)}>Annuler</Button>
                  </span>
                </form>
              )}
            </li>
          );
        })}
      </ul>

      <form className="profiles-add" onSubmit={(e) => { e.preventDefault(); if (addName.trim()) add(); }}>
        <Field label="Ajouter un profil" htmlFor="profiles-add-input">
          <input
            id="profiles-add-input" className="ui-input" type="text" maxLength={60} placeholder="Prénom"
            value={addName} onChange={(e) => setAddName(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="secondary" icon="plus" disabled={locked || !addName.trim()}>Ajouter</Button>
      </form>
      {profiles.length > 1 && owner && (
        // La personne de l'appareil : ses alertes ouvertes ne quittent que son accueil.
        <SettingRow label="Cet appareil" htmlFor="device-owner" info="Une alerte ouverte ici disparaît seulement pour cette personne.">
          <select id="device-owner" className="ui-input" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </SettingRow>
      )}
      {offline && <p className="set-note">Hors ligne : les profils ne peuvent pas être modifiés pour l'instant.</p>}
      {error && <p className="set-error" role="alert">{error}</p>}
      {notice && <p className="set-ok" role="status">{notice}</p>}
    </Card>
  );
}
