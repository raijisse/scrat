import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { useScope } from "../../ScopeContext";
import type { Property, PropertyFacts, PropertyOwnerCopy, PropertyOwners, PropertySeen, PropertyUsage } from "../../types";
import { todayLocalIso } from "../../utils/dates";
import { ApiError } from "../../api-error";
import { parseAmount } from "../../utils/parseAmount";
import { normalizeLabel } from "../../utils/mergeProfiles";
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

export interface Draft {
  label: string;
  price: string;
  rows: OwnerRow[] | null;
  /** Date d'achat (AAAA-MM-JJ) ; vide : inconnue. */
  date: string;
  /** Vide : non renseigné. */
  usage: PropertyUsage | "";
}

export const USAGE_LABELS: Record<PropertyUsage, string> = {
  principale: "Résidence principale",
  secondaire: "Résidence secondaire",
  locatif: "Locatif",
};

/** Date et usage envoyés avec le bien : vides → effacés (null). */
export function factsOf(draft: Pick<Draft, "date" | "usage">): PropertyFacts {
  return { purchaseDate: draft.date || null, usage: draft.usage || null };
}

/** Usage proposé pour un nouveau bien : principale s'il n'y en a pas encore, sinon secondaire. */
export function defaultUsage(properties: Pick<Property, "usage">[]): PropertyUsage {
  return properties.some((p) => p.usage === "principale") ? "secondaire" : "principale";
}

/** Ce que le formulaire enverrait, et le refus à montrer une fois nom et prix donnés. */
export function useChecked(draft: Draft, members: string[]) {
  const nameOf = useNameOf();
  const price = parseAmount(draft.price);
  const { owners, total, bad } = readOwners(draft.rows ?? []);
  // Résidence secondaire ou locatif : la date d'achat fait la plus-value.
  const undated = (draft.usage === "secondaire" || draft.usage === "locatif") && !draft.date ? "Indique la date d'achat." : null;
  const error = bad ? `Part de ${nameOf(bad)} : entre 0 et 100 %.` : (ownersError(draft.label, price, owners, members, nameOf) ?? undated);
  const basics = draft.label.trim() !== "" && Number.isFinite(price) && price > 0;
  return { price, owners, total, error, shown: basics ? error : null, nameOf };
}

export function Fields({
  id, draft, onDraft, total, message, onSubmit, children, lead, owners = true, priceLabel = "Prix d'achat",
}: {
  id: string;
  draft: Draft;
  onDraft: (d: Draft) => void;
  total: number;
  message: string | null;
  onSubmit: (e: FormEvent) => void;
  children?: ReactNode;
  /** Sous le nom (l'accueil y met la valeur du jour). */
  lead?: ReactNode;
  /** Faux : pas de parts à saisir (un seul membre dans le foyer). */
  owners?: boolean;
  priceLabel?: string;
}) {
  return (
    <form id={id} className="pat-form" onSubmit={onSubmit}>
      <label className="pat-field">
        <span>Nom du bien</span>
        <input
          className="ui-input" type="text" autoComplete="off" placeholder="ex. Résidence principale"
          value={draft.label} onChange={(e) => onDraft({ ...draft, label: e.target.value })}
        />
      </label>
      {lead}
      <div className="pat-row2">
        <label className="pat-field">
          <span>{priceLabel}</span>
          <AmountInput className="ui-input" value={draft.price} onChange={(raw) => onDraft({ ...draft, price: raw })} placeholder="ex. 290 000" />
        </label>
        <label className="pat-field">
          <span>Date d'achat</span>
          <input className="ui-input" type="date" max={todayLocalIso()} value={draft.date} onChange={(e) => onDraft({ ...draft, date: e.target.value })} />
        </label>
      </div>
      <label className="pat-field">
        <span>Usage</span>
        <select className="ui-input" value={draft.usage} onChange={(e) => onDraft({ ...draft, usage: e.target.value as Draft["usage"] })}>
          {draft.usage === "" && <option value="">—</option>}
          {(Object.keys(USAGE_LABELS) as PropertyUsage[]).map((u) => <option key={u} value={u}>{USAGE_LABELS[u]}</option>)}
        </select>
      </label>
      {!owners ? null : draft.rows ? <PropertyOwnersEditor rows={draft.rows} total={total} onChange={(rows) => onDraft({ ...draft, rows })} /> : <p className="pat-field-hint">…</p>}
      {message && <p className="pat-field-error" role="alert">{message}</p>}
      {children}
    </form>
  );
}

/** `onCreated` : les propriétaires, chez qui une copie vient d'être écrite. */
export function NewPropertySheet({ onClose, onCreated }: { onClose: () => void; onCreated: (ownerIds: string[]) => void }) {
  const app = useAppData();
  const me = app.currentProfile;
  const [members] = useState(() => householdMembers(me, app.households ?? [], app.profiles ?? []));
  const [draft, setDraft] = useState<Draft>(() => ({
    label: "", price: "", rows: ownerRows(members, [], me, app.profiles.map((p) => p.id)), date: "", usage: defaultUsage(app.properties ?? []),
  }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { price, owners, total, error, shown } = useChecked(draft, members);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (error || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await invoke("add_property", { label: draft.label.trim(), purchasePrice: price, owners, ...factsOf(draft) });
      onCreated(owners.map((o) => o.profile_id));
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
const STALE_MESSAGE = "Le bien a changé entre-temps : vérifie puis enregistre.";

const priceText = (x: number) => String(x).replace(".", ",");

function seenOf(read: PropertyOwners): PropertySeen {
  return { copies: read.owners.map((o) => ({ profile_id: o.profile_id, property_id: o.property_id })), modified_at: read.modified_at };
}

function changedSince(a: PropertyOwners, b: PropertyOwners): boolean {
  const ids = (r: PropertyOwners) => r.owners.map((o) => `${o.profile_id}:${o.property_id}`).sort().join(" ");
  return a.modified_at !== b.modified_at || ids(a) !== ids(b);
}

/** Après l'écriture : la copie du profil (null s'il n'est plus propriétaire),
 *  les copies déjà là qui restent, et les profils dont le patrimoine a changé. */
export type PropertySaved = { mine: Property | null; kept: PropertyOwnerCopy[]; touched: string[] };

export function EditPropertySheet({
  profileId, propertyId, label, purchasePrice, onClose, onSaved, onStale,
}: {
  /** Profil qui détient la copie `propertyId` et reçoit l'écriture. */
  profileId: string;
  propertyId: string;
  label: string;
  purchasePrice: number;
  onClose: () => void;
  onSaved: (saved: PropertySaved) => void | Promise<void>;
  /** Le bien a changé ailleurs depuis l'ouverture : la fiche s'est relue. */
  onStale?: () => void;
}) {
  // Ce que le serveur a rendu : la modification le renvoie (`seen`), périmé → 409.
  const [read, setRead] = useState<PropertyOwners | null>(null);
  const copies = read?.owners ?? null;
  const members = read?.members ?? [profileId];
  const [draft, setDraft] = useState<Draft>({ label, price: priceText(purchasePrice), rows: null, date: "", usage: "" });
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // « Séparer les biens » : homonymes saisis chacun à 100 % (ancien formulaire), groupe au-delà de 100 %.
  const [separating, setSeparating] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const checks = useChecked(draft, members);
  const { price, owners, total, nameOf } = checks;
  const { profiles } = useAppData();
  const { scope } = useScope();
  const overfull = !!copies && copies.reduce((t, c) => t + c.share, 0) > 1 + 1e-9;
  const sameName = separating && !!read && normalizeLabel(draft.label) === normalizeLabel(read.label);
  const error = sameName ? "Change le nom pour séparer les biens." : checks.error;
  const shown = sameName ? error : checks.shown;
  const removed = copies && !separating ? removedCopies(copies, owners) : [];
  const warning = removalLine(removed, nameOf, scope.kind === "profile" ? scope.id : null);

  const apply = (res: PropertyOwners) => {
    setRead(res);
    setSeparating(false);
    // Libellé et prix du serveur, pas ceux de la page : une page périmée déferait un renommage.
    const rows = ownerRows(res.members, res.owners, undefined, profiles.map((p) => p.id));
    setDraft({ label: res.label, price: priceText(res.purchase_price), rows, date: res.purchase_date ?? "", usage: res.usage ?? "" });
  };

  useEffect(() => {
    let live = true;
    invoke<PropertyOwners>("get_property_owners", { profileId, propertyId }).then(
      (res) => live && apply(res),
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
    if (Date.now() - confirmOpenedAt.current < CONFIRM_GUARD_MS) {
      // Ce clic a mis le focus sur « Supprimer » : une Entrée juste après confirmerait.
      back.current?.focus();
      return;
    }
    void save();
  };

  /** Relit les propriétaires après un 409 : vrai si le bien a changé depuis la lecture. */
  const reread = async (): Promise<boolean> => {
    const res = await invoke<PropertyOwners>("get_property_owners", { profileId, propertyId }).catch(() => null);
    if (!res || !read || !changedSince(read, res)) return false;
    apply(res);
    return true;
  };

  const save = async () => {
    if (busy || !copies || !read) return;
    setBusy(true);
    setFailed(null);
    try {
      const mine = await invoke<Property | null>("update_property", {
        profileId, propertyId, label: draft.label.trim(), purchasePrice: price, owners, seen: seenOf(read), detach: separating, ...factsOf(draft),
      });
      const touched = [...new Set([...copies.map((c) => c.profile_id), ...owners.map((o) => o.profile_id)])];
      await onSaved({ mine, kept: copies.filter((c) => !removed.includes(c)), touched });
      onClose();
    } catch (err) {
      setConfirming(false);
      setBusy(false);
      if (err instanceof ApiError && err.status === 409 && (await reread())) {
        setFailed(STALE_MESSAGE);
        onStale?.();
        return;
      }
      setFailed(operationError(err, "Le bien n'a pas été modifié. Réessaie."));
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
        {overfull && !separating && (
          <Button variant="secondary" onClick={() => {
            setSeparating(true);
            change({ ...draft, rows: (draft.rows ?? []).filter((r) => r.profileId === profileId) });
          }}>Séparer les biens</Button>
        )}
        {confirming && warning && <p className="prop-confirm" role="alert">{warning}</p>}
      </Fields>
    </Sheet>
  );
}
