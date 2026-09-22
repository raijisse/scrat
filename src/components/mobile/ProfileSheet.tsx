import { useState } from "react";
import { useAppData } from "../../AppDataContext";
import { BottomSheet } from "./BottomSheet";
import "./ProfileSheet.css";
import { Icon } from "../icons/Icon";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Feuille de bascule de profil (remplace le menu déroulant Ph1). */
export function ProfileSheet({ open, onClose }: Props) {
  const { profiles, currentProfile, switchProfile, addProfile } = useAppData();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return; // ignore re-entry from a fast double-tap
    const trimmed = name.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setError(null);
    try {
      await addProfile(trimmed);
      setName("");
      setAdding(false);
      onClose();
    } catch {
      // Id dupliqué (course cross-device) ou lien offline : on garde la
      // feuille ouverte plutôt que d'échouer en silence.
      setError("Impossible d'ajouter le profil.");
    } finally {
      setSubmitting(false);
    }
  };

  const cancelAdd = () => {
    setName("");
    setAdding(false);
    setError(null);
  };

  return (
    <BottomSheet open={open} onClose={onClose} label="Profil">
      <h2 className="profile-sheet-title">Profil</h2>
      {profiles.map((p) => (
        <button
          key={p.id}
          type="button"
          className={`profile-row${p.id === currentProfile ? " profile-row-active" : ""}`}
          onClick={() => { switchProfile(p.id); onClose(); }}
        >
          <span className="profile-row-avatar" style={{ background: p.color }}>{p.name[0]?.toUpperCase() ?? "?"}</span>
          <span className="profile-row-name">{p.name}</span>
          {p.id === currentProfile && <span className="profile-row-check" aria-hidden="true"><Icon name="check" /></span>}
        </button>
      ))}
      {adding ? (
        <>
          <form className="profile-add-form" onSubmit={confirmAdd}>
            <input
              autoFocus
              className="profile-add-input"
              placeholder="Prénom"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="profile-add-confirm" aria-label="Ajouter" disabled={submitting}><Icon name="check" /></button>
            <button type="button" className="profile-add-cancel" aria-label="Annuler" onClick={cancelAdd}><Icon name="close" /></button>
          </form>
          {error && <p className="profile-add-error" role="alert">{error}</p>}
        </>
      ) : (
        <button
          type="button"
          className="profile-row profile-row-add"
          onClick={() => setAdding(true)}
        >
          <span className="profile-row-avatar profile-row-add-avatar" aria-hidden="true">+</span>
          <span className="profile-row-name">Ajouter un profil</span>
        </button>
      )}
    </BottomSheet>
  );
}
