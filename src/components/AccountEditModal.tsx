import { useEffect, useRef, useState } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, AssetClass, EnvelopeType } from "../types";
import { CLASS_LABELS, ENVELOPE_LABELS, sidebarSection } from "../utils";
import "./EntryFormModal.css";
import "./EnvelopeEditModal.css";
import { Icon } from "./icons/Icon";
import { MASKED_CLASS, usePrivacyMask } from "./ui/AmountInput";
import "./ui/AmountInput.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];

interface Props {
  account: Account;
  onClose: () => void;
  onSaved: () => void;
  /** Ouvre l'opération « Correction » : c'est elle qui change le solde actuel. */
  onCorrectBalance?: () => void;
}

export function AccountEditModal({ account, onClose, onSaved, onCorrectBalance }: Props) {
  const [label, setLabel] = useState(account.label);
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(account.envelope_type);
  const [openingDate, setOpeningDate] = useState(account.opening_date ?? "");
  const [balance, setBalance] = useState(String(account.initial_balance));
  const [totalDeposits, setTotalDeposits] = useState(account.total_deposits != null ? String(account.total_deposits) : "");
  const [assetClass, setAssetClass] = useState<AssetClass | "">(account.asset_class ?? "");
  // Mode confidentialité : montants pré-remplis masqués tant qu'on ne les retape pas.
  const balanceMask = usePrivacyMask(balance);
  const depositsMask = usePrivacyMask(totalDeposits);
  const [busy, setBusy] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const isLivret = sidebarSection({ envelope_type: envelopeType, asset_class: assetClass || null }) === "livrets";
  const dated = DATED_TYPES.includes(envelopeType);
  const labelInvalid = label.trim() === "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || labelInvalid) return;
    setBusy(true);
    try {
      await invoke("update_account", {
        accountId: account.id,
        label: label.trim(),
        envelopeType,
        openingDate: dated && openingDate ? openingDate : null,
        // Livrets edit their balance; investments keep theirs (cash via CashEditor).
        initialBalance: isLivret ? (parseFloat(balance) || 0) : account.initial_balance,
        totalDeposits: totalDeposits.trim() ? parseFloat(totalDeposits) : null,
      });
      if ((account.asset_class ?? "") !== assetClass) {
        await invoke("set_account_asset_class", {
          accountId: account.id,
          assetClass: assetClass || null,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      console.error("[scrat] update_account failed", err);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" data-testid="modal-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Éditer le compte">
        <div className="modal-header"><button className="modal-close" aria-label="Fermer" onClick={onClose}><Icon name="close" /></button></div>
        <div className="modal-body">
          <form onSubmit={submit}>
            <h2 className="envelope-modal-title">Éditer le compte</h2>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="edit-account-label">Libellé</label>
              <input id="edit-account-label" className="form-input" type="text" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="edit-account-type">Type d'enveloppe</label>
              <select id="edit-account-type" className="form-input" value={envelopeType} onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}>
                {(Object.keys(ENVELOPE_LABELS) as EnvelopeType[]).map((t) => <option key={t} value={t}>{ENVELOPE_LABELS[t]}</option>)}
              </select>
            </div>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="edit-account-asset-class">Classe d'actif (part cash)</label>
              <select id="edit-account-asset-class" className="form-input" value={assetClass}
                onChange={(e) => setAssetClass(e.target.value as AssetClass | "")}>
                <option value="">Automatique</option>
                {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
                  <option key={c} value={c}>{CLASS_LABELS[c]}</option>
                ))}
              </select>
            </div>
            {dated && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="edit-account-opening">Date d'ouverture</label>
                <input id="edit-account-opening" className="form-input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
              </div>
            )}
            {isLivret && (
              <div className="envelope-modal-field">
                {/* initial_balance : le point de départ, pas le solde du jour (le dernier relevé l'emporte). */}
                <label className="envelope-modal-label" htmlFor="edit-account-balance">Solde à l'ouverture</label>
                <input id="edit-account-balance" aria-describedby="edit-account-balance-help" className={balanceMask.masked ? `form-input ${MASKED_CLASS}` : "form-input"} type="number" step="any" value={balance} onChange={(e) => { balanceMask.setTyped(e.target.value); setBalance(e.target.value); }} />
                <p id="edit-account-balance-help" className="envelope-modal-help">
                  Le point de départ du compte ; le solde actuel vient du dernier relevé.
                  {onCorrectBalance && (
                    <>
                      {" "}
                      <button type="button" className="ui-link envelope-modal-link" onClick={onCorrectBalance}>
                        Corriger le solde actuel
                      </button>
                    </>
                  )}
                </p>
              </div>
            )}
            {!isLivret && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="edit-account-total-deposits">Total versé (optionnel)</label>
                <input id="edit-account-total-deposits" className={depositsMask.masked ? `form-input ${MASKED_CLASS}` : "form-input"} type="number" step="any"
                  placeholder="Versements cumulés, hors gains"
                  value={totalDeposits} onChange={(e) => { depositsMask.setTyped(e.target.value); setTotalDeposits(e.target.value); }} />
              </div>
            )}
            <div className="envelope-modal-actions">
              <button type="button" className="envelope-modal-cancel" onClick={onClose}>Annuler</button>
              <button type="submit" className="envelope-modal-submit" disabled={busy || labelInvalid}>{busy ? "..." : "Enregistrer"}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
