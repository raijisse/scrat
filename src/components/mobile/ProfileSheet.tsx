import { useAppData } from "../../AppDataContext";
import { BottomSheet } from "./BottomSheet";
import "./ProfileSheet.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Feuille de bascule de profil (remplace le menu déroulant Ph1). */
export function ProfileSheet({ open, onClose }: Props) {
  const { profiles, currentProfile, switchProfile } = useAppData();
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
    </BottomSheet>
  );
}
