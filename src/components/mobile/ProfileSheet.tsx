import { useState } from "react";
import { useAppData } from "../../AppDataContext";
import { BottomSheet } from "./BottomSheet";
import "./ProfileSheet.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Feuille de bascule de profil (remplace le menu déroulant Ph1). */
export function ProfileSheet({ open, onClose }: Props) {
  const { profiles, currentProfile, switchProfile, addProfile } = useAppData();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  const confirmAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    await addProfile(trimmed);
    setName("");
    setAdding(false);
    onClose();
  };

  const cancelAdd = () => {
    setName("");
    setAdding(false);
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
          {p.id === currentProfile && <span className="profile-row-check" aria-hidden="true">✓</span>}
        </button>
      ))}
      {adding ? (
        <form className="profile-add-form" onSubmit={confirmAdd}>
          <input
            autoFocus
            className="profile-add-input"
            placeholder="Prénom"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="profile-add-confirm" aria-label="Ajouter">✓</button>
          <button type="button" className="profile-add-cancel" aria-label="Annuler" onClick={cancelAdd}>✕</button>
        </form>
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
