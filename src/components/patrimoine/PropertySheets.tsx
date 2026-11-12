import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import type { Property, PropertyOwnerCopy, PropertyOwners } from "../../types";
import { parseAmount } from "../../utils/parseAmount";
import { operationError } from "../../utils/operations";
import {
  householdMembers, ownerRows, ownersError, readOwners, removalLine, removedCopies, type OwnerRow,
} from "../../utils/propertyOwners";
import { AmountInput, Button, Sheet } from "../ui";
import { PropertyOwnersEditor } from "./PropertyOwnersEditor";
import "./patrimoine.css";
import "./PropertySheets.css";

/**
 * Créer ou modifier un bien : nom, prix d'achat, propriétaires du foyer et
 * leur part. Un bien commun = une copie par propriétaire, que le serveur tient
 * toutes en une écriture (property_ops.rs) ; les refus sont les siens.
 */

function useNameOf() {
  const { profiles } = useAppData();
  return (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
}

interface Draft {
  label: string;
  price: string;
  rows: OwnerRow[] | null;
}

/** Ce que le formulaire enverrait, et le refus à montrer une fois nom et prix donnés. */
function useChecked(draft: Draft, members: string[]) {
  const nameOf = useNameOf();
  const price = parseAmount(draft.price);
  const { owners, total, bad } = readOwners(draft.rows ?? []);
  const error = bad ? `Part de ${nameOf(bad)} : entre 0 et 100 %.` : ownersError(draft.label, price, owners, members, nameOf);
  const basics = draft.label.trim() !== "" && Number.isFinite(price) && price > 0;
  return { price, owners, total, error, shown: basics ? error : null, nameOf };
}

function Fields({
  id, draft, onDraft, total, message, onSubmit, children,
}: {
  id: string;
  draft: Draft;
  onDraft: (d: Draft) => void;
  total: number;
  message: string | null;
  onSubmit: (e: FormEvent) => void;
  children?: ReactNode;
}) {
  return (
    <form id={id} className="pat-form" onSubmit={onSubmit}>
      <label className="pat-field">
        <span>Nom du bien</span>
        <input
          className="pat-input" type="text" autoComplete="off" placeholder="ex. Résidence principale"
          value={draft.label} onChange={(e) => onDraft({ ...draft, label: e.target.value })}
        />
      </label>
      <label className="pat-field">
        <span>Prix d'achat</span>
        <AmountInput className="pat-input" value={draft.price} onChange={(raw) => onDraft({ ...draft, price: raw })} placeholder="ex. 290 000" />
      </label>
      {draft.rows ? <PropertyOwnersEditor rows={draft.rows} total={total} onChange={(rows) => onDraft({ ...draft, rows })} /> : <p className="pat-field-hint">…</p>}
      {message && <p className="pat-field-error" role="alert">{message}</p>}
      {children}
    </form>
  );
}

export function NewPropertySheet({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const app = useAppData();
  const me = app.currentProfile;
  const [members] = useState(() => householdMembers(me, app.households ?? [], app.profiles ?? []));
  const [draft, setDraft] = useState<Draft>(() => ({ label: "", price: "", rows: ownerRows(members, [], me) }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { price, owners, total, error, shown } = useChecked(draft, members);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (error || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await invoke("add_property", { label: draft.label.trim(), purchasePrice: price, owners });
      onCreated();
      onClose();
    } catch (err) {
      setFailed(operationError(err, "Le bien n'a pas été créé. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Nouveau bien immobilier"
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="property-new" disabled={!!error || busy}>{busy ? "…" : "Créer"}</Button>
        </div>
      }
    >
      <Fields id="property-new" draft={draft} onDraft={(d) => { setDraft(d); setFailed(null); }} total={total} message={failed ?? shown} onSubmit={submit} />
    </Sheet>
  );
}

const CONFIRM_GUARD_MS = 400;

/** Après l'écriture : la copie du profil (null s'il n'est plus propriétaire)
 *  et les copies déjà là qui restent. */
export type PropertySaved = { mine: Property | null; kept: PropertyOwnerCopy[] };

export function EditPropertySheet({
  profileId, propertyId, label, purchasePrice, onClose, onSaved,
}: {
  /** Profil qui détient la copie `propertyId` et reçoit l'écriture. */
  profileId: string;
  propertyId: string;
  label: string;
  purchasePrice: number;
  onClose: () => void;
  onSaved: (saved: PropertySaved) => void | Promise<void>;
}) {
  const [copies, setCopies] = useState<PropertyOwnerCopy[] | null>(null);
  const [members, setMembers] = useState<string[]>([profileId]);
  const [draft, setDraft] = useState<Draft>({ label, price: String(purchasePrice).replace(".", ","), rows: null });
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { price, owners, total, error, shown, nameOf } = useChecked(draft, members);
  const removed = copies ? removedCopies(copies, owners) : [];
  const warning = removalLine(removed, nameOf);

  useEffect(() => {
    let live = true;
    invoke<PropertyOwners>("get_property_owners", { profileId, propertyId }).then(
      (res) => {
        if (!live) return;
        setCopies(res.owners);
        setMembers(res.members);
        setDraft((d) => ({ ...d, rows: ownerRows(res.members, res.owners) }));
      },
      (err) => live && setFailed(operationError(err, "Propriétaires illisibles. Réessaie.")),
    );
    return () => {
      live = false;
    };
  }, [profileId, propertyId]);

  // Le 2e clic d'un double-clic tombe sur « Supprimer », qui prend la place d'« Enregistrer ».
  const confirmOpenedAt = useRef(0);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) back.current?.focus();
  }, [confirming]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (error || busy || !copies) return;
    // Un envoi du formulaire (Entrée, clic) ne retire jamais personne : seul « Supprimer » le fait.
    if (warning) {
      if (!confirming) {
        confirmOpenedAt.current = Date.now();
        setConfirming(true);
      }
      return;
    }
    void save();
  };

  const confirm = () => {
    if (Date.now() - confirmOpenedAt.current < CONFIRM_GUARD_MS) return;
    void save();
  };

  const save = async () => {
    if (busy || !copies) return;
    setBusy(true);
    setFailed(null);
    try {
      const mine = await invoke<Property | null>("update_property", { profileId, propertyId, label: draft.label.trim(), purchasePrice: price, owners });
      await onSaved({ mine, kept: copies.filter((c) => !removed.includes(c)) });
      onClose();
    } catch (err) {
      setFailed(operationError(err, "Le bien n'a pas été modifié. Réessaie."));
      setConfirming(false);
      setBusy(false);
    }
  };

  const change = (d: Draft) => {
    setDraft(d);
    setConfirming(false);
    setFailed(null);
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Modifier le bien"
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          {confirming ? (
            <>
              <Button ref={back} variant="ghost" onClick={() => setConfirming(false)}>Retour</Button>
              <Button variant="danger" onClick={confirm} disabled={busy}>{busy ? "…" : "Supprimer"}</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>Annuler</Button>
              <Button variant="primary" type="submit" form="property-edit" disabled={!!error || busy || !copies}>{busy ? "…" : "Enregistrer"}</Button>
            </>
          )}
        </div>
      }
    >
      <Fields id="property-edit" draft={draft} onDraft={change} total={total} message={failed ?? shown} onSubmit={submit}>
        {confirming && warning && <p className="prop-confirm" role="alert">{warning}</p>}
      </Fields>
    </Sheet>
  );
}
