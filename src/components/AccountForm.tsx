import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { useScope, useWriteProfile } from "../ScopeContext";
import type { Account, EnvelopeType } from "../types";
import { ENVELOPE_LABELS } from "../utils";
import { parseAmount } from "../utils/parseAmount";
import { useDeviceOwner } from "../utils/seenInsights";
import { AmountInput, Button, enterToNextField, Field, Segmented, Sheet } from "./ui";
import { accountPath } from "./shell/routes";
import "./patrimoine/patrimoine.css";

const DATED_TYPES: EnvelopeType[] = ["pea", "pea_pme", "per", "pee", "assurance_vie"];
const INVEST_TYPES: EnvelopeType[] = ["pea", "pea_pme", "cto", "per", "pee", "assurance_vie"];
const LIVRET_TYPES: EnvelopeType[] = ["livret_a", "ldds", "lep", "pel", "other"];
/** Comptes faits de lignes cotées : leur valeur vient des lignes, pas d'un solde. */
const LINE_TYPES: EnvelopeType[] = ["pea", "pea_pme", "cto"];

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
  const { members, forgetSummaries } = useScope();
  // Vue foyer : le compte se crée chez son titulaire, sans quitter le foyer ;
  // par défaut, la personne de cet appareil.
  const foyer = write.reason === "foyer";
  const { owner: deviceOwner } = useDeviceOwner();
  const [holder, setHolder] = useState(deviceOwner);
  const holderId = members.some((m) => m.id === holder) ? holder : members[0]?.id ?? "";
  const canCreate = write.canWrite || (foyer && !!holderId);
  const at = foyer ? { profileId: holderId } : {};
  const groups = section === "crypto"
    ? [{ label: "Crypto", types: ["other"] as Choice[] }]
    : section === "livrets"
      ? [{ label: "Épargne", types: LIVRET_TYPES as Choice[] }]
      : section === "investissements"
        ? [{ label: "Placements", types: INVEST_TYPES as Choice[] }]
        : ALL_GROUPS;

  const first = groups[0].types[0];
  // Le libellé part du type (« Livret A », « PEA ») et le suit tant qu'on n'y touche pas.
  const defaultLabel = (c: Choice) => (section === "crypto" ? "Crypto" : choiceLabel(c));
  const [choice, setChoice] = useState<Choice>(first);
  const [label, setLabel] = useState(() => defaultLabel(first));
  const [labelTouched, setLabelTouched] = useState(false);
  const [target, setTarget] = useState("");
  const [openingDate, setOpeningDate] = useState("");
  const [balance, setBalance] = useState("");
  const [totalDeposits, setTotalDeposits] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCrypto = section === "crypto" || choice === "crypto";
  const envelopeType: EnvelopeType = choice === "crypto" ? "other" : choice;
  // Un compte sans lignes (livret, assurance-vie, PER, PEE) se crée avec son solde.
  const holdsBalance = !isCrypto && !LINE_TYPES.includes(envelopeType);
  const showDeposits = isCrypto || INVEST_TYPES.includes(envelopeType);
  const dated = DATED_TYPES.includes(envelopeType);
  const labelInvalid = label.trim() === "";
  const pick = (c: Choice) => {
    setChoice(c);
    if (!labelTouched || label.trim() === "") {
      setLabel(defaultLabel(c));
      setLabelTouched(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || labelInvalid || !canCreate) return;
    setBusy(true);
    setError(null);
    try {
      const created = await invoke<Account>("add_account", {
        ...at,
        label: label.trim(),
        envelopeType,
        initialBalance: holdsBalance ? (parseAmount(balance) || 0) : 0,
        target: parseAmount(target) || 0,
        openingDate: dated && openingDate ? openingDate : null,
        totalDeposits: totalDeposits.trim() && Number.isFinite(parseAmount(totalDeposits)) ? parseAmount(totalDeposits) : null,
      });
      if (isCrypto) {
        // Le compte rejoint le groupe Crypto par sa classe d'actifs.
        await invoke("set_account_asset_class", { ...at, accountId: created.id, assetClass: "crypto" });
      }
      if (foyer) forgetSummaries([holderId]);
      await reload();
      if (onCreated) {
        onCreated(created);
        setLabel(defaultLabel(choice)); setLabelTouched(false);
        setBalance(""); setTarget(""); setOpeningDate(""); setTotalDeposits("");
        setBusy(false);
        return;
      }
      onClose();
      navigate(accountPath(foyer ? `${holderId}:${created.id}` : created.id));
    } catch (err) {
      console.error("[scrat] add_account failed", err);
      setError("Le compte n'a pas été créé. Réessaie.");
      setBusy(false);
    }
  };

  // Entrée passe au champ suivant ; seul le dernier crée le compte.
  const last = dated ? "date" : showDeposits ? "deposits" : "target";
  const hint = (field: string) => (field === last ? "done" : "next");

  return (
    <Sheet
      open
      onClose={onClose}
      title="Nouveau compte"
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="account-form" disabled={busy || labelInvalid || !canCreate}>
            {busy ? "…" : "Créer"}
          </Button>
        </div>
      }
    >
      <form id="account-form" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        {foyer && (
          <Field label="Titulaire" htmlFor="account-holder">
            <Segmented
              variant="ui"
              block
              label="Titulaire"
              value={holderId}
              onChange={setHolder}
              options={members.map((m) => ({ value: m.id, label: m.name }))}
            />
          </Field>
        )}
        <Field label="Type">
          <select className="ui-input" value={choice} onChange={(e) => pick(e.target.value as Choice)}>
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
        </Field>
        <Field label="Libellé">
          <input
            className="ui-input"
            type="text"
            autoComplete="off"
            enterKeyHint="next"
            value={label}
            aria-invalid={labelInvalid || undefined}
            // Prérempli : taper remplace, tant qu'on n'y a pas touché.
            onFocus={(e) => !labelTouched && e.currentTarget.select()}
            onChange={(e) => {
              setLabelTouched(true);
              setLabel(e.target.value);
            }}
          />
        </Field>
        {holdsBalance && (
          <Field label="Solde actuel">
            <AmountInput className="ui-input" value={balance} onChange={(raw) => setBalance(raw)} placeholder="0" enterKeyHint="next" />
          </Field>
        )}
        <div className="pat-row2">
          <Field label="Objectif (optionnel)">
            <AmountInput className="ui-input" value={target} onChange={(raw) => setTarget(raw)} placeholder="0" enterKeyHint={hint("target")} />
          </Field>
          {showDeposits && (
            <Field label="Total versé (optionnel)">
              <AmountInput className="ui-input" value={totalDeposits} onChange={(raw) => setTotalDeposits(raw)} placeholder="Versements cumulés" enterKeyHint={hint("deposits")} />
            </Field>
          )}
        </div>
        {dated && (
          <Field label={envelopeType === "pee" ? "Date d'adhésion" : "Date d'ouverture"}>
            <input className="ui-input" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} enterKeyHint="done" />
          </Field>
        )}
        {error && <p className="ui-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
