import { useId, useState } from "react";
import { invoke } from "../../invoke-adapter";
import type { Account, EnvelopeType } from "../../types";
import { parseAmount } from "../../utils/parseAmount";
import { AmountInput, Button } from "../ui";
import { Field } from "../settings/Field";

/** Types proposés au premier lancement, groupés comme dans Patrimoine. */
const KINDS: { group: string; items: { value: string; label: string }[] }[] = [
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
const DEFAULT_LABEL: Record<string, string> = {
  livret_a: "Livret A", ldds: "LDDS", lep: "LEP", pel: "PEL", pea: "PEA", pea_pme: "PEA-PME", cto: "Compte-titres",
  assurance_vie: "Assurance-vie", per: "PER", pee: "PEE", crypto: "Crypto", other: "",
};

/** Ce que add_account reçoit pour un type proposé (la crypto est un compte
 *  « autre » classé crypto juste après sa création). */
export function accountPayload(kind: string, label: string, value: number, openingDate: string) {
  return {
    label: label.trim() || DEFAULT_LABEL[kind] || "Compte",
    envelopeType: (kind === "crypto" ? "other" : kind) as EnvelopeType,
    initialBalance: Number.isFinite(value) ? value : 0,
    target: 0,
    openingDate: DATED.has(kind) && openingDate ? openingDate : null,
    totalDeposits: null,
  };
}

/**
 * Ajout rapide d'un compte au premier lancement : type, nom, valeur actuelle
 * et, si elle compte pour l'impôt, la date d'ouverture. La valeur devient le
 * solde de départ — y compris pour un PEA ou un compte-titres, dont les lignes
 * pourront être détaillées plus tard depuis la fiche (ux-d09 : plus de compte
 * d'investissement créé à 0 €).
 */
export function QuickAccountForm({ onAdded, disabled }: { onAdded: (account: Account) => void; disabled?: boolean }) {
  const uid = useId();
  const [kind, setKind] = useState("livret_a");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const [opening, setOpening] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = parseAmount(value);
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await invoke<Account>("add_account", accountPayload(kind, label, amount, opening));
      if (kind === "crypto" && created?.id) {
        await invoke("set_account_asset_class", { accountId: created.id, assetClass: "crypto" });
      }
      setLabel("");
      setValue("");
      setOpening("");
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
          <select id={`${uid}-kind`} className="fld-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.items.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="Nom" htmlFor={`${uid}-label`}>
          <input
            id={`${uid}-label`}
            className="fld-input"
            maxLength={60}
            placeholder={DEFAULT_LABEL[kind] || "Ex. Compte courant"}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        <Field label="Valeur aujourd'hui" htmlFor={`${uid}-value`}>
          <span className="hh-amount">
            <AmountInput id={`${uid}-value`} className="fld-input" placeholder="0" enterKeyHint="done" value={value} onChange={(raw) => setValue(raw)} />
            <span className="hh-cur" aria-hidden="true">€</span>
          </span>
        </Field>
        {DATED.has(kind) && (
          <Field label="Date d'ouverture" htmlFor={`${uid}-open`} hint={kind === "assurance_vie" ? "8 ans après : fiscalité allégée." : kind === "per" ? "Bloqué jusqu'à la retraite." : "5 ans après : fiscalité allégée."}>
            <input id={`${uid}-open`} className="fld-input" type="date" value={opening} onChange={(e) => setOpening(e.target.value)} />
          </Field>
        )}
      </div>
      {error && <p className="fld-error" role="alert">{error}</p>}
      <Button type="submit" variant="secondary" icon="plus" disabled={disabled || busy || !valid}>
        Ajouter ce compte
      </Button>
    </form>
  );
}
