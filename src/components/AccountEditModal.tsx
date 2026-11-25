import { useState, type FormEvent } from "react";
import { invoke } from "../invoke-adapter";
import type { Account, AssetClass, EnvelopeType } from "../types";
import { CLASS_LABELS, ENVELOPE_LABELS, sidebarSection } from "../utils";
import { localId, operationError } from "../utils/operations";
import { parseAmount } from "../utils/parseAmount";
import { hasEuroFund } from "../utils/cash";
import { fmtNumber } from "../utils/format";
import { AmountInput, Button, Check, Field, Sheet } from "./ui";
import "./patrimoine/patrimoine.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];
/** Livrets, PEL et épargne salariale (PEE) ne se tiennent qu'en France : pas de « Hors de France ». */
const FRENCH_ONLY: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel", "pee"];

/** Champ à ouvrir directement (lien d'une alerte « À compléter »). */
export type AccountEditFocus = "ouverture" | "verse";

interface Props {
  account: Account;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** Ouvre l'opération « Correction » : c'est elle qui change le solde actuel. */
  onCorrectBalance?: () => void;
  /** Titulaire du compte en vue foyer (id préfixé) ; profil courant sinon. */
  profileId?: string;
  /** Champ qui prend le focus à l'ouverture. */
  focus?: AccountEditFocus;
}

/** « Modifier le compte » (⋯ d'une fiche compte) : libellé, enveloppe, classe
 *  d'actif, date d'ouverture, et le solde de départ ou le total versé. */
export function AccountEditModal({ account, onClose, onSaved, onCorrectBalance, profileId, focus }: Props) {
  const [label, setLabel] = useState(account.label);
  const [envelopeType, setEnvelopeType] = useState<EnvelopeType>(account.envelope_type);
  const [openingDate, setOpeningDate] = useState(account.opening_date ?? "");
  const [balance, setBalance] = useState(String(account.initial_balance));
  const [totalDeposits, setTotalDeposits] = useState(account.total_deposits != null ? String(account.total_deposits) : "");
  const [assetClass, setAssetClass] = useState<AssetClass | "">(account.asset_class ?? "");
  // Taux du fonds euros, saisi en pourcents (« 2,5 »), gardé en décimal.
  const savedRate = account.euro_fund_rate ?? null;
  const [euroRate, setEuroRate] = useState(savedRate != null ? fmtNumber(savedRate * 100, { maxDecimals: 2 }) : "");
  const [abroad, setAbroad] = useState(!!account.abroad);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLivret = sidebarSection({ envelope_type: envelopeType, asset_class: assetClass || null }) === "livrets";
  const dated = DATED_TYPES.includes(envelopeType);
  const euroFund = hasEuroFund(envelopeType);
  const ratePct = euroRate.trim() ? parseAmount(euroRate) : null;
  const rateInvalid = euroFund && ratePct != null && !(Number.isFinite(ratePct) && ratePct >= 0 && ratePct <= 20);
  const labelInvalid = label.trim() === "";
  const deposits = totalDeposits.trim() ? parseAmount(totalDeposits) : null;
  // En foyer : chez le titulaire, avec l'id qu'il connaît.
  const target = profileId ? { profileId } : {};
  const accountId = localId(account.id, profileId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || labelInvalid || rateInvalid) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("update_account", {
        ...target,
        accountId,
        label: label.trim(),
        envelopeType,
        openingDate: dated && openingDate ? openingDate : null,
        // Livrets edit their balance; investments keep theirs (cash via CashEditor).
        initialBalance: isLivret ? (parseAmount(balance) || 0) : account.initial_balance,
        totalDeposits: deposits != null && Number.isFinite(deposits) ? deposits : null,
        abroad: abroad && !FRENCH_ONLY.includes(envelopeType),
      });
      const rate = euroFund && ratePct != null ? Math.round(ratePct * 100) / 10_000 : null;
      if (euroFund && rate !== savedRate) {
        await invoke("set_account_euro_rate", { ...target, accountId, rate });
      }
      if ((account.asset_class ?? "") !== assetClass) {
        await invoke("set_account_asset_class", {
          ...target,
          accountId,
          assetClass: assetClass || null,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      console.error("[scrat] update_account failed", err);
      setError(operationError(err, "Le compte n'a pas été modifié. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Modifier le compte"
      description={account.label}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="account-edit-form" disabled={busy || labelInvalid || rateInvalid}>
            {busy ? "…" : "Enregistrer"}
          </Button>
        </div>
      }
    >
      <form id="account-edit-form" className="pat-form" onSubmit={submit} noValidate>
        <Field label="Libellé">
          <input className="ui-input" type="text" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} aria-invalid={labelInvalid || undefined} />
        </Field>
        <div className="pat-row2">
          <Field label="Type d'enveloppe">
            <select className="ui-input" value={envelopeType} onChange={(e) => setEnvelopeType(e.target.value as EnvelopeType)}>
              {(Object.keys(ENVELOPE_LABELS) as EnvelopeType[]).map((t) => <option key={t} value={t}>{ENVELOPE_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Classe d'actif (part cash)">
            <select className="ui-input" value={assetClass} onChange={(e) => setAssetClass(e.target.value as AssetClass | "")}>
              <option value="">Automatique</option>
              {(Object.keys(CLASS_LABELS) as AssetClass[]).map((c) => (
                <option key={c} value={c}>{CLASS_LABELS[c]}</option>
              ))}
            </select>
          </Field>
        </div>
        {dated && (
          <Field label={envelopeType === "pee" ? "Date d'adhésion" : "Date d'ouverture"}>
            <input className="ui-input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} data-autofocus={focus === "ouverture" || undefined} />
          </Field>
        )}
        {isLivret && (
          // initial_balance : le point de départ, pas le solde du jour (le dernier relevé l'emporte).
          <Field
            label="Solde à l'ouverture"
            hint={
              <>
                Le point de départ du compte ; le solde actuel vient du dernier relevé.
                {onCorrectBalance && (
                  <>
                    {" "}
                    <button type="button" className="ui-link" onClick={onCorrectBalance}>
                      Corriger le solde actuel
                    </button>
                  </>
                )}
              </>
            }
          >
            <AmountInput className="ui-input" value={balance} onChange={(raw) => setBalance(raw)} />
          </Field>
        )}
        {euroFund && (
          <Field label="Taux du fonds euros, % par an (optionnel)" error={rateInvalid ? "Entre 0 et 20 %" : undefined}>
            <input
              className="ui-input"
              inputMode="decimal"
              autoComplete="off"
              placeholder="2,5"
              value={euroRate}
              onChange={(e) => setEuroRate(e.target.value)}
            />
          </Field>
        )}
        {!isLivret && (
          <Field label="Total versé (optionnel)">
            <AmountInput className="ui-input" placeholder="Versements cumulés, hors gains" value={totalDeposits} onChange={(raw) => setTotalDeposits(raw)} data-autofocus={focus === "verse" || undefined} />
          </Field>
        )}
        {!FRENCH_ONLY.includes(envelopeType) && (
          <Check checked={abroad} onChange={setAbroad}>Hors de France</Check>
        )}
        {error && <p className="ui-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
