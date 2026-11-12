import { useState, type FormEvent } from "react";
import { invoke } from "../invoke-adapter";
import type { PropertyUpdate } from "../types";
import { parseAmount } from "../utils/parseAmount";
import { todayLocalIso } from "../utils/dates";
import { applyOps, deleteCreated, inputValue, operationError, valuationOp, writtenToast } from "../utils/operations";
import { statementCrd } from "../utils/propertyEquity";
import { fmtDate } from "../utils/format";
import { AmountInput, Button, enterToNextField, Money, Sheet, useToast } from "./ui";
import { useCoOwners } from "./patrimoine/coOwners";
import "./patrimoine/patrimoine.css";

/**
 * Biens immobiliers : création (nom, prix d'achat, quote-part) et mise à jour
 * d'une estimation (valeur, capital restant dû ; avec un prêt, la valeur
 * seule), chacune dans une feuille. Libellés en clair (ux-d14) : « Capital
 * restant dû », « Ta part ».
 */

export function NewPropertySheet({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [label, setLabel] = useState("");
  const [price, setPrice] = useState("");
  const [share, setShare] = useState("100");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = parseAmount(price);
  const s = parseAmount(share);
  const invalid = label.trim() === "" || !Number.isFinite(p) || p <= 0 || !Number.isFinite(s) || s <= 0 || s > 100;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("add_property", { label: label.trim(), purchasePrice: p, share: s / 100 });
      onCreated();
      onClose();
    } catch {
      setError("Le bien n'a pas été créé. Réessaie.");
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Nouveau bien immobilier"
      description="Ajoute ensuite sa valeur estimée et le capital restant dû depuis sa fiche."
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="property-new" disabled={invalid || busy}>{busy ? "…" : "Créer"}</Button>
        </div>
      }
    >
      <form id="property-new" className="pat-form" onSubmit={submit}>
        <label className="pat-field">
          <span>Nom du bien</span>
          <input className="pat-input" type="text" autoComplete="off" placeholder="ex. Résidence principale" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <div className="pat-row2">
          <label className="pat-field">
            <span>Prix d'achat</span>
            <AmountInput className="pat-input" value={price} onChange={(raw) => setPrice(raw)} placeholder="ex. 290 000" />
          </label>
          <label className="pat-field">
            <span>Ta part (%)</span>
            <AmountInput className="pat-input" value={share} onChange={(raw) => setShare(raw)} placeholder="100" />
          </label>
        </div>
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}

/** Nouvelle estimation d'un bien : valeur estimée et capital restant dû,
 *  datés, en une opération (relevé de bien). Avec un prêt, l'échéancier
 *  donne le restant dû : seule la valeur est demandée. Bien commun : la
 *  même opération relève la copie de chaque co-déclarant. */
export function PropertyUpdateSheet({
  profileId, propertyId, label, last, statementDates = [], loanCrd = null, coOwnerIds = [], currency, onClose, onSaved,
}: {
  /** Profil qui détient le bien (id local `propertyId`). */
  profileId: string;
  propertyId: string;
  label: string;
  last: PropertyUpdate | null;
  /** Dates qui ont déjà une estimation : le serveur la remplace (un relevé par jour). */
  statementDates?: string[];
  /** Restant dû du jour selon les prêts du bien ; null sans prêt. */
  loanCrd?: number | null;
  /** Co-déclarants du profil : leur copie du bien (même libellé) est relevée aussi. */
  coOwnerIds?: string[];
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const coOwners = useCoOwners(coOwnerIds, label);
  const [date, setDate] = useState(todayLocalIso());
  // Au centime : enregistrer sans rien toucher réécrit le dernier relevé tel quel.
  const [value, setValue] = useState(last ? inputValue(last.estimated_value, 2) : "");
  const [crd, setCrd] = useState(last ? inputValue(statementCrd(last), 2) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = parseAmount(value);
  const c = loanCrd ?? parseAmount(crd);
  const invalid = !Number.isFinite(v) || v <= 0 || !Number.isFinite(c) || c < 0 || !date || coOwners == null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const owed = loanCrd == null ? { crd: c } : {};
      const targets = [{ profile_id: profileId, property_id: propertyId }, ...coOwners.filter((t) => t.profile_id !== profileId)];
      const created = await applyOps([valuationOp({ date, value: v, ...owed, targets })], { profileId });
      const when = fmtDate(date);
      toast.show(writtenToast(`Estimation du ${when} enregistrée`, () => deleteCreated(created, { profileId }), onSaved, `Estimation du ${when} retirée`));
      onSaved();
      onClose();
    } catch (err) {
      setError(operationError(err, "L'estimation n'a pas été enregistrée. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Mettre à jour le bien"
      description={label}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="property-update" disabled={invalid || busy}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="property-update" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField}>
        <label className="pat-field">
          <span>Date de l'estimation</span>
          <input className="pat-input" type="date" value={date} max={todayLocalIso()} onChange={(e) => setDate(e.target.value)} enterKeyHint="next" />
        </label>
        <div className="pat-row2">
          <label className="pat-field">
            <span>Valeur estimée du bien</span>
            <AmountInput className="pat-input" value={value} onChange={(raw) => setValue(raw)} enterKeyHint={loanCrd == null ? "next" : "done"} data-autofocus />
          </label>
          {loanCrd == null && (
            <label className="pat-field">
              <span>Capital restant dû</span>
              <AmountInput className="pat-input" value={crd} onChange={(raw) => setCrd(raw)} enterKeyHint="done" />
            </label>
          )}
        </div>
        {loanCrd != null ? (
          <p className="pat-field-hint">
            Restant dû selon ton prêt : <Money value={loanCrd} currency={currency} />.
          </p>
        ) : last && (
          <p className="pat-field-hint">
            Dernière estimation : <Money value={last.estimated_value} currency={currency} /> · reste dû <Money value={statementCrd(last)} currency={currency} />.
          </p>
        )}
        {statementDates.includes(date) && <p className="pat-field-hint">Remplace l'estimation du {fmtDate(date)}.</p>}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
