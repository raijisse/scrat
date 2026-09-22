import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS } from "../utils";
import "./EntryFormModal.css";
import "./EnvelopeEditModal.css";
import "./AccountForm.css";
import { Icon } from "./icons/Icon";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];
const INVEST_TYPES: EnvelopeType[] = ["pea", "pea_pme", "cto", "per", "pee", "assurance_vie"];
const LIVRET_TYPES: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel", "other"];
const CRYPTO_TYPES: EnvelopeType[] = ["other"];

interface Props {
  section: "investissements" | "livrets" | "crypto";
  onClose: () => void;
  onCreated?: (account: Account) => void;
}

export function AccountForm({ section, onClose, onCreated }: Props) {
  const navigate = useNavigate();
  const { reload } = useAppData();
  const isLivret = section === "livrets";
  const types = section === "crypto" ? CRYPTO_TYPES : section === "livrets" ? LIVRET_TYPES : INVEST_TYPES;

  const [label, setLabel] = useState("");
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(types[0]);
  const [target, setTarget] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [balance, setBalance] = useState("");
  const [totalDeposits, setTotalDeposits] = useState("");
  const [busy, setBusy] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const dated = DATED_TYPES.includes(envelopeType);
  const labelInvalid = label.trim() === "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || labelInvalid) return;
    setBusy(true);
    try {
      const created = await invoke<Account>("add_account", {
        label: label.trim(),
        envelopeType,
        initialBalance: isLivret ? (parseFloat(balance) || 0) : 0,
        target: parseFloat(target) || 0,
        openingDate: dated && openingDate ? openingDate : null,
        totalDeposits: totalDeposits.trim() ? parseFloat(totalDeposits) : null,
      });
      if (section === "crypto") {
        // add_account has no asset_class param — mark it after creation so it
        // joins the Crypto section (sidebarSection reads account.asset_class).
        await invoke("set_account_asset_class", {
          accountId: created.id,
          assetClass: "crypto",
        });
      }
      await reload();
      if (onCreated) {
        onCreated(created);
        // reset so the user can add another without leaving the wizard
        setLabel(""); setBalance(""); setTarget(""); setOpeningDate(""); setTotalDeposits("");
        setBusy(false);
        return;
      }
      onClose();
      navigate(`/comptes/${created.id}`);
    } catch (err) {
      console.error("[scrat] add_account failed", err);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" data-testid="modal-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label="Nouveau compte">
        <div className="modal-header"><button className="modal-close" aria-label="Fermer" onClick={onClose}><Icon name="close" /></button></div>
        <div className="modal-body">
          <form onSubmit={submit}>
            <h2 className="envelope-modal-title">Nouveau compte</h2>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="account-label">Libellé</label>
              <input id="account-label" className="form-input" type="text" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="account-type">Type</label>
              <select id="account-type" className="form-input" value={envelopeType} onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}>
                {types.map((t) => <option key={t} value={t}>{ENVELOPE_LABELS[t]}</option>)}
              </select>
            </div>
            {isLivret && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="account-balance">Solde actuel</label>
                <input id="account-balance" className="form-input" type="number" step="any" value={balance} onChange={(e) => setBalance(e.target.value)} />
              </div>
            )}
            <div className="envelope-modal-field">
              <label className="envelope-modal-label" htmlFor="account-target">Objectif (optionnel)</label>
              <input id="account-target" className="form-input" type="number" step="any" value={target} onChange={(e) => setTarget(e.target.value)} />
            </div>
            {!isLivret && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="account-total-deposits">Total versé (optionnel)</label>
                <input id="account-total-deposits" className="form-input" type="number" step="any"
                  placeholder="Versements cumulés, hors gains"
                  value={totalDeposits} onChange={(e) => setTotalDeposits(e.target.value)} />
              </div>
            )}
            {dated && (
              <div className="envelope-modal-field">
                <label className="envelope-modal-label" htmlFor="account-opening">Date d'ouverture</label>
                <input id="account-opening" className="form-input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
              </div>
            )}
            <div className="envelope-modal-actions">
              <button type="button" className="envelope-modal-cancel" onClick={onClose}>Annuler</button>
              <button type="submit" className="envelope-modal-submit" disabled={busy || labelInvalid}>{busy ? "..." : "Créer"}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
