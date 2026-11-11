import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { useScope, useWriteProfile } from "../ScopeContext";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS } from "../utils";
import { parseAmount } from "../utils/parseAmount";
import { AmountInput, Button, Callout, Sheet } from "./ui";
import { accountPath } from "./shell/routes";
import "./patrimoine/patrimoine.css";
// Styles de champ partagés (.form-input…) d'écrans encore historiques.
import "./form-fields.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];
const INVEST_TYPES: EnvelopeType[] = ["pea", "pea_pme", "cto", "per", "pee", "assurance_vie"];
const LIVRET_TYPES: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel", "other"];

/** Choix proposés, rangés comme la page Patrimoine. « crypto » = compte
 *  « autre » marqué crypto (add_account n'a pas de classe d'actifs). */
type Choice = EnvelopeType | "crypto";
const ALL_GROUPS: { label: string; types: Choice[] }[] = [
  { label: "Épargne réglementée", types: ["livret_a", "ldds", "lep", "pel"] },
  { label: "Bourse", types: ["pea", "pea_pme", "cto"] },
  { label: "Assurance-vie", types: ["assurance_vie"] },
  { label: "Retraite & épargne salariale", types: ["per", "pee"] },
  { label: "Autres", types: ["crypto", "other"] },
];
const choiceLabel = (c: Choice) => (c === "crypto" ? "Crypto" : ENVELOPE_LABELS[c]);

interface Props {
  /** Restreint les types (anciens points d'entrée : palette, accueil). */
  section?: "investissements" | "livrets" | "crypto";
  onClose: () => void;
  /** Fourni : reste ouvert et se vide après création (assistant d'accueil). */
  onCreated?: (account: Account) => void;
}

/** Nouveau compte, dans une feuille (bottom-sheet sur téléphone). */
export function AccountForm({ section, onClose, onCreated }: Props) {
  const navigate = useNavigate();
  const { reload } = useAppData();
  const write = useWriteProfile();
  const { members } = useScope();
  const groups = section === "crypto"
    ? [{ label: "Crypto", types: ["other"] as Choice[] }]
    : section === "livrets"
      ? [{ label: "Épargne", types: LIVRET_TYPES as Choice[] }]
      : section === "investissements"
        ? [{ label: "Placements", types: INVEST_TYPES as Choice[] }]
        : ALL_GROUPS;

  const [label, setLabel] = useState("");
  const [choice, setChoice] = useState<Choice>(groups[0].types[0]);
  const [target, setTarget] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [balance, setBalance] = useState("");
  const [totalDeposits, setTotalDeposits] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCrypto = section === "crypto" || choice === "crypto";
  const envelopeType: EnvelopeType = choice === "crypto" ? "other" : choice;
  const holdsBalance = !isCrypto && LIVRET_TYPES.includes(envelopeType);
  const dated = DATED_TYPES.includes(envelopeType);
  const labelInvalid = label.trim() === "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || labelInvalid || !write.canWrite) return;
    setBusy(true);
    setError(null);
    try {
      const created = await invoke<Account>("add_account", {
        label: label.trim(),
        envelopeType,
        initialBalance: holdsBalance ? (parseAmount(balance) || 0) : 0,
        target: parseAmount(target) || 0,
        openingDate: dated && openingDate ? openingDate : null,
        totalDeposits: totalDeposits.trim() && Number.isFinite(parseAmount(totalDeposits)) ? parseAmount(totalDeposits) : null,
      });
      if (isCrypto) {
        // Le compte rejoint le groupe Crypto par sa classe d'actifs.
        await invoke("set_account_asset_class", { accountId: created.id, assetClass: "crypto" });
      }
      await reload();
      if (onCreated) {
        onCreated(created);
        setLabel(""); setBalance(""); setTarget(""); setOpeningDate(""); setTotalDeposits("");
        setBusy(false);
        return;
      }
      onClose();
      navigate(accountPath(created.id));
    } catch (err) {
      console.error("[scrat] add_account failed", err);
      setError("Le compte n'a pas été créé. Réessaie.");
      setBusy(false);
    }
  };

  if (write.reason === "foyer") {
    return (
      <Sheet open onClose={onClose} title="Nouveau compte" description="Un compte appartient à une personne du foyer.">
        <div className="pat-form">
          <Callout>Choisis le profil qui détient ce compte : la vue foyer cumule les données sans pouvoir y écrire.</Callout>
          <div className="pat-sheet-foot">
            {members.map((m) => (
              <Button key={m.id} variant="secondary" onClick={() => write.chooseProfile(m.id)}>Profil de {m.name}</Button>
            ))}
          </div>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title="Nouveau compte"
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="account-form" disabled={busy || labelInvalid || !write.canWrite}>
            {busy ? "…" : "Créer"}
          </Button>
        </div>
      }
    >
      <form id="account-form" className="pat-form" onSubmit={submit}>
        <label className="pat-field">
          <span>Libellé</span>
          <input className="pat-input" type="text" autoComplete="off" placeholder="PEA Bourse Direct" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="pat-field">
          <span>Type</span>
          <select className="pat-input" value={choice} onChange={(e) => setChoice(e.target.value as Choice)}>
            {groups.map((g) =>
              groups.length === 1 ? (
                g.types.map((t) => <option key={t} value={t}>{choiceLabel(t)}</option>)
              ) : (
                <optgroup key={g.label} label={g.label}>
                  {g.types.map((t) => <option key={t} value={t}>{choiceLabel(t)}</option>)}
                </optgroup>
              ),
            )}
          </select>
        </label>
        {holdsBalance && (
          <label className="pat-field">
            <span>Solde actuel</span>
            <AmountInput className="pat-input" value={balance} onChange={(raw) => setBalance(raw)} placeholder="0" />
          </label>
        )}
        <div className="pat-row2">
          <label className="pat-field">
            <span>Objectif (optionnel)</span>
            <AmountInput className="pat-input" value={target} onChange={(raw) => setTarget(raw)} placeholder="0" />
          </label>
          {!holdsBalance && (
            <label className="pat-field">
              <span>Total versé (optionnel)</span>
              <AmountInput className="pat-input" value={totalDeposits} onChange={(raw) => setTotalDeposits(raw)} placeholder="Versements cumulés" />
            </label>
          )}
        </div>
        {dated && (
          <label className="pat-field">
            <span>{envelopeType === "pee" ? "Date d'adhésion" : "Date d'ouverture"}</span>
            <input className="pat-input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
            <span className="pat-field-hint">Elle fixe l'échéance fiscale ({envelopeType === "assurance_vie" ? "8 ans" : "5 ans"}).</span>
          </label>
        )}
        {!holdsBalance && (
          <p className="pat-field-hint">Après la création, ajoute les lignes détenues et les liquidités depuis la fiche du compte (bouton « Opération »).</p>
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
