import { useEffect, useId, useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import type { Loan, LoanTarget, Property } from "../../types";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { applyOps, operationError, valuationOp } from "../../utils/operations";
import { householdMembers, ownerRows } from "../../utils/propertyOwners";
import { AmountInput, Button } from "../ui";
import { Fields, factsOf, useChecked, type Draft } from "../patrimoine/PropertySheets";
import { LoanTermsFields } from "../patrimoine/LoanSheets";
import { emptyLoanDraft, readLoanDraft, coOwnerTargets, type LoanDraft } from "../patrimoine/loanModel";
import { fetchCoOwnerData } from "../patrimoine/coOwners";
import "../patrimoine/patrimoine.css";
import "../patrimoine/PropertySheets.css";

/**
 * Accueil, étape facultative : le logement et son prêt. Les champs sont ceux
 * de « Nouveau bien » (PropertySheets) et de « Ajouter un prêt » (LoanSheets) ;
 * le restant dû se calcule par l'échéancier (loans.rs). Enregistrer écrit le
 * bien chez chaque propriétaire, le prêt sur chaque copie, puis l'estimation
 * du jour (relevé : le point ne la redemande pas ce mois-ci).
 */
export function HomeStep({ onNext }: { onNext: () => void }) {
  const app = useAppData();
  const uid = useId();
  const me = app.currentProfile;
  const today = todayLocalIso();
  const members = householdMembers(me, app.households ?? [], app.profiles ?? []);
  const order = (app.profiles ?? []).map((p) => p.id);
  const [draft, setDraft] = useState<Draft>(() => ({
    label: "Résidence principale", price: "", rows: ownerRows(members, [], me, order), date: "", usage: "principale",
  }));
  // Le foyer vient d'être enregistré : ses membres arrivent avec le rechargement.
  const membersKey = members.join("|");
  useEffect(() => {
    setDraft((d) => (d.rows && d.rows.length === members.length ? d : { ...d, rows: ownerRows(members, [], me, order) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [membersKey]);
  const [value, setValue] = useState("");
  const [loan, setLoan] = useState<LoanDraft>(() => ({ ...emptyLoanDraft(today), first: "", start: "" }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const worth = parseAmount(value);
  // Prix d'achat facultatif ici : la valeur du jour le remplace.
  const priced = { ...draft, price: draft.price.trim() ? draft.price : value };
  const { price, owners, total, error } = useChecked(priced, members);
  const hasLoan = loan.principal.trim() !== "";
  const read = readLoanDraft(loan);
  const loanError = hasLoan && !read.fields ? read.error ?? "Complète le prêt." : null;
  const invalid = !(worth > 0) || !!error || !!loanError;
  const shown = failed ?? (value.trim() ? error ?? (loan.principal && loan.rate && loan.duration && loan.first ? loanError : null) : null);

  const setLoanPatch = (patch: Partial<LoanDraft>) => setLoan((d) => ({ ...d, ...patch }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const label = draft.label.trim();
      const mine = await invoke<Property>("add_property", { label, purchasePrice: price, owners, ...factsOf(draft) });
      const others = owners.map((o) => o.profile_id).filter((id) => id !== me);
      const targets: LoanTarget[] = [{ profile_id: me, property_id: mine.id }, ...coOwnerTargets(label, await fetchCoOwnerData(others))];
      if (hasLoan && read.fields) {
        await invoke<Loan>("add_loan", { loan: read.fields, targets, insurance: [] });
      }
      // Avec un prêt, le restant dû vient de l'échéancier ; sans, il est nul.
      await applyOps([valuationOp({ date: today, value: worth, ...(hasLoan ? {} : { crd: 0 }), targets })]);
      await app.reload();
      onNext();
    } catch (err) {
      setFailed(operationError(err, "Le logement n'a pas été enregistré. Réessaie."));
      setBusy(false);
    }
  };

  const formId = `${uid}-home`;
  return (
    <div className="ob-step">
      <h2 className="ob-title">Ton logement</h2>
      <p className="ob-lead">Optionnel.</p>
      <Fields
        id={formId}
        draft={draft}
        onDraft={(d) => { setDraft(d); setFailed(null); }}
        total={total}
        message={shown}
        onSubmit={submit}
        owners={members.length > 1}
        lead={
          <label className="pat-field">
            <span>Valeur aujourd'hui</span>
            <AmountInput className="ui-input" value={value} onChange={(raw) => { setValue(raw); setFailed(null); }} placeholder="ex. 320 000" />
          </label>
        }
      >
        <fieldset className="prop-owners ob-loan">
          <legend>Prêt</legend>
          <LoanTermsFields draft={loan} set={setLoanPatch} withStart={false} />
        </fieldset>
      </Fields>
      <div className="ob-actions">
        <Button variant="secondary" size="lg" onClick={onNext}>Passer</Button>
        <Button variant="primary" size="lg" type="submit" form={formId} disabled={invalid || busy}>{busy ? "…" : "Enregistrer le logement"}</Button>
      </div>
    </div>
  );
}
