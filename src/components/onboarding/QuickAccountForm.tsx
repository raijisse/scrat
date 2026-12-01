import { useId, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { Account, EnvelopeType } from "../../types";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { AmountInput, Button, Field } from "../ui";

/** Types proposés au premier lancement, groupés comme dans Patrimoine. */
export const ACCOUNT_KINDS: { group: string; items: { value: string; label: string }[] }[] = [
  { group: "Épargne réglementée", items: [
    { value: "livret_a", label: "Livret A" }, { value: "ldds", label: "LDDS" },
    { value: "lep", label: "LEP" }, { value: "pel", label: "PEL" },
  ] },
  { group: "Bourse", items: [
    { value: "pea", label: "PEA" }, { value: "pea_pme", label: "PEA-PME" }, { value: "cto", label: "Compte-titres (CTO)" },
  ] },
  { group: "Assurance-vie", items: [{ value: "assurance_vie", label: "Assurance-vie" }] },
  { group: "Retraite et épargne salariale", items: [
    { value: "per", label: "PER" }, { value: "pee", label: "PEE (épargne salariale)" },
  ] },
  { group: "Autres", items: [{ value: "crypto", label: "Crypto" }, { value: "other", label: "Autre compte" }] },
];

/** Dates qui changent la fiscalité : 5 ans (PEA, PEE), 8 ans (AV), PER. */
const DATED = new Set(["pea", "pea_pme", "assurance_vie", "per", "pee"]);
/** Enveloppes fiscales : l'impôt de sortie se calcule sur valeur − versé
 *  (utils/exitTax.ts). Leur valeur du jour n'est pas un versé. */
const VERSED = new Set([...DATED, "cto", "crypto"]);
const DEFAULT_LABEL: Record<string, string> = {
  livret_a: "Livret A", ldds: "LDDS", lep: "LEP", pel: "PEL", pea: "PEA", pea_pme: "PEA-PME", cto: "Compte-titres",
  assurance_vie: "Assurance-vie", per: "PER", pee: "PEE", crypto: "Crypto", other: "",
};

/** Ce que add_account reçoit pour un type proposé (la crypto est un compte
 *  « autre » classé crypto juste après sa création). Enveloppe fiscale : la
 *  valeur du jour part en relevé (`releveOf`), pas en solde d'ouverture, qui
 *  compterait comme versé ; versé laissé vide → versé inconnu, impôt « — ». */
export function accountPayload(kind: string, label: string, value: number, openingDate: string, versed = NaN) {
  const taxed = VERSED.has(kind);
  return {
    label: label.trim() || DEFAULT_LABEL[kind] || "Compte",
    envelopeType: (kind === "crypto" ? "other" : kind) as EnvelopeType,
    initialBalance: taxed || !Number.isFinite(value) ? 0 : value,
    target: 0,
    openingDate: DATED.has(kind) && openingDate ? openingDate : null,
    totalDeposits: taxed && Number.isFinite(versed) && versed >= 0 ? versed : null,
  };
}

/** La saisie de l'accueil vaut relevé du jour : le point ne redemande pas le compte ce mois-ci. */
export function releveOf(accountId: string, value: number, today = todayLocalIso()) {
  return { accountId, date: today, contribution: 0, balance: Number.isFinite(value) ? value : 0, deductible: false };
}

/**
 * Ajout rapide d'un compte au premier lancement : type, nom, valeur actuelle
 * et, pour une enveloppe fiscale, la date d'ouverture et le versé. La valeur
 * est enregistrée comme relevé du jour — y compris pour un PEA ou un
 * compte-titres, dont les lignes pourront être détaillées plus tard depuis la
 * fiche (ux-d09 : plus de compte d'investissement créé à 0 €).
 */
export function QuickAccountForm({ onAdded, disabled }: { onAdded: (account: Account) => void; disabled?: boolean }) {
  const uid = useId();
  const [kind, setKind] = useState("livret_a");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const [opening, setOpening] = useState("");
  const [versed, setVersed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = parseAmount(value);
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const deposits = versed.trim() === "" ? NaN : parseAmount(versed);
      const created = await invoke<Account>("add_account", accountPayload(kind, label, amount, opening, deposits));
      if (kind === "crypto" && created?.id) {
        await invoke("set_account_asset_class", { accountId: created.id, assetClass: "crypto" });
      }
      if (created?.id) await invoke("add_entry", releveOf(created.id, amount));
      setLabel("");
      setValue("");
      setOpening("");
      setVersed("");
      onAdded(created);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="ob-quick"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="ob-quick-grid">
        <Field label="Type" htmlFor={`${uid}-kind`}>
          <select id={`${uid}-kind`} className="ui-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {ACCOUNT_KINDS.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.items.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="Nom" htmlFor={`${uid}-label`}>
          <input
            id={`${uid}-label`}
            className="ui-input"
            maxLength={60}
            placeholder={DEFAULT_LABEL[kind] || "Ex. Compte courant"}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        {/* Date et versé côte à côte : la valeur prend sa ligne. */}
        <Field label="Valeur aujourd'hui" htmlFor={`${uid}-value`} className={DATED.has(kind) ? "ob-span2" : undefined}>
          <span className="hh-amount">
            <AmountInput id={`${uid}-value`} className="ui-input" placeholder="0" enterKeyHint="done" value={value} onChange={(raw) => setValue(raw)} />
            <span className="hh-cur" aria-hidden="true">€</span>
          </span>
        </Field>
        {DATED.has(kind) && (
          <Field label={kind === "pee" ? "Date d'adhésion" : "Date d'ouverture"} htmlFor={`${uid}-open`}>
            <input id={`${uid}-open`} className="ui-input" type="date" value={opening} onChange={(e) => setOpening(e.target.value)} />
          </Field>
        )}
        {VERSED.has(kind) && (
          <Field label="Versé depuis l'ouverture" htmlFor={`${uid}-versed`}>
            <span className="hh-amount">
              <AmountInput id={`${uid}-versed`} className="ui-input" placeholder="Facultatif" enterKeyHint="done" value={versed} onChange={(raw) => setVersed(raw)} />
              <span className="hh-cur" aria-hidden="true">€</span>
            </span>
          </Field>
        )}
      </div>
      {error && <p className="ui-field-error" role="alert">{error}</p>}
      <Button type="submit" variant="secondary" icon="plus" disabled={disabled || busy || !valid}>
        Ajouter ce compte
      </Button>
    </form>
  );
}
