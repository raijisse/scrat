import { useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "../../invoke-adapter";
import type { DashboardLoan, InsuranceFields, Loan, LoanAdjustment, LoanFields, LoanInsurancePeriod } from "../../types";
import { addMonths, installmentDate, loanView, previewInsurance, previewPayment, validateAdjustment } from "../../utils/loans";
import { loanCrdAt } from "../../utils/propertyEquity";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { fmtDate } from "../../utils/format";
import { operationError, settle, writtenToast } from "../../utils/operations";
import { AmountInput, Button, enterToNextField, Money, Segmented, Sheet, useToast, type ToastOptions } from "../ui";
import {
  emptyInsuranceDraft, emptyLoanDraft, insuranceDraftOf, loanDraftOf, readInsuranceDraft, readLoanDraft,
  type InsuranceDraft, type LoanDraft,
} from "./loanModel";
import { useCoOwners } from "./coOwners";

/**
 * Feuilles des prêts (fiche bien) : ajouter ou modifier un prêt, corriger le
 * restant dû, changer d'assurance, supprimer. Une requête par geste ; le
 * serveur tient à jour chaque copie d'un prêt de bien commun.
 */

interface Common {
  /** Profil qui reçoit l'écriture. */
  profileId: string;
  currency: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

/** Les conditions d'un prêt telles qu'enregistrées : « Annuler » les réécrit. */
function loanFieldsOf(l: Loan): LoanFields {
  return {
    label: l.label, kind: l.kind, principal: l.principal, annual_rate: l.annual_rate, duration_months: l.duration_months,
    start_date: l.start_date, first_payment_date: l.first_payment_date, deferral_months: l.deferral_months, deferral_kind: l.deferral_kind,
  };
}

function insuranceFieldsOf(p: LoanInsurancePeriod): InsuranceFields {
  return { start_date: p.start_date, label: p.label, mode: p.mode, monthly: p.monthly, annual_rate: p.annual_rate };
}

/** Une écriture, puis la feuille se ferme. `confirm` : le toast qui la dit
 *  et la défait (règle du 12/11/2026) ; une suppression, elle, est confirmée avant. */
function useSubmit(fallback: string, onSaved: Common["onSaved"], onClose: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(write: () => Promise<T>, confirm?: (done: T) => ToastOptions) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const done = await write();
      if (confirm) toast.show(confirm(done));
      await settle(onSaved);
      onClose();
    } catch (err) {
      setError(operationError(err, fallback));
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Foot({ form, busy, disabled, label, onClose }: { form: string; busy: boolean; disabled: boolean; label: string; onClose: () => void }) {
  return (
    <div className="pat-sheet-foot">
      <Button variant="ghost" onClick={onClose}>Annuler</Button>
      <Button variant="primary" type="submit" form={form} disabled={disabled || busy}>{busy ? "…" : label}</Button>
    </div>
  );
}

function InsuranceFieldset({ draft, onDraft, withDate, optional }: { draft: InsuranceDraft; onDraft: (d: InsuranceDraft) => void; withDate: boolean; optional?: boolean }) {
  return (
    <>
      <div className="pat-row2">
        <label className="pat-field">
          <span>{optional ? "Assureur (facultatif)" : "Assureur"}</span>
          <input className="ui-input" type="text" autoComplete="off" placeholder="ex. Contrat de la banque" value={draft.label} onChange={(e) => onDraft({ ...draft, label: e.target.value })} />
        </label>
        {withDate && (
          <label className="pat-field">
            <span>Date d'effet</span>
            <input className="ui-input" type="date" value={draft.start} onChange={(e) => onDraft({ ...draft, start: e.target.value })} />
          </label>
        )}
      </div>
      <Segmented<"fixed" | "rate_on_crd">
        label="Calcul de l'assurance"
        variant="ui"
        block
        value={draft.mode}
        onChange={(mode) => onDraft({ ...draft, mode, amount: "" })}
        options={[{ value: "fixed", label: "Montant fixe" }, { value: "rate_on_crd", label: "Taux sur le restant dû" }]}
      />
      <label className="pat-field">
        <span>{draft.mode === "fixed" ? "Montant par mois (€)" : "Taux annuel (%)"}</span>
        <AmountInput className="ui-input" value={draft.amount} onChange={(raw) => onDraft({ ...draft, amount: raw })} placeholder={draft.mode === "fixed" ? "ex. 35" : "ex. 0,10"} />
      </label>
    </>
  );
}

// ─── Prêt ────────────────────────────────────────────────────────────────────

/** Les conditions d'un prêt : montant, taux, durée, dates. `withStart` faux
 *  (accueil) : seule la première échéance est demandée, le déblocage la
 *  précède d'un mois. */
export function LoanTermsFields({ draft, set, withStart = true }: { draft: LoanDraft; set: (patch: Partial<LoanDraft>) => void; withStart?: boolean }) {
  const first = (
    <label className="pat-field">
      <span>Première échéance</span>
      <input
        className="ui-input" type="date" value={draft.first} min={withStart ? draft.start : undefined}
        onChange={(e) => set(withStart ? { first: e.target.value, firstTouched: true } : { first: e.target.value, firstTouched: true, start: e.target.value && addMonths(e.target.value, -1) })}
      />
    </label>
  );
  return (
    <>
      <div className="pat-row2">
        <label className="pat-field">
          <span>Montant emprunté</span>
          <AmountInput className="ui-input" value={draft.principal} onChange={(raw) => set({ principal: raw })} placeholder="ex. 200 000" data-autofocus={withStart || undefined} />
        </label>
        <label className="pat-field">
          <span>Taux annuel (%)</span>
          <AmountInput className="ui-input" value={draft.rate} onChange={(raw) => set({ rate: raw })} placeholder="ex. 3,5 · 0 pour un PTZ" />
        </label>
      </div>
      <div className="pat-row2 loan-row-keep">
        <label className="pat-field">
          <span>Durée</span>
          <AmountInput className="ui-input" value={draft.duration} onChange={(raw) => set({ duration: raw })} />
        </label>
        <div className="pat-field">
          <span>Unité</span>
          <Segmented<"ans" | "mois">
            label="Unité de la durée"
            variant="ui"
            block
            value={draft.unit}
            onChange={(unit) => set({ unit })}
            options={[{ value: "ans", label: "Ans" }, { value: "mois", label: "Mois" }]}
          />
        </div>
      </div>
      {withStart ? (
        <div className="pat-row2">
          <label className="pat-field">
            <span>Déblocage des fonds</span>
            <input className="ui-input" type="date" value={draft.start} onChange={(e) => set({ start: e.target.value })} />
          </label>
          {first}
        </div>
      ) : first}
    </>
  );
}

/** Ajouter un prêt (avec son assurance de départ) ou en modifier les conditions. */
export function LoanFormSheet({
  profileId, propertyId, propertyLabel, loan, coOwnerIds, currency, onClose, onSaved,
}: Common & {
  /** Id local du bien chez `profileId`. */
  propertyId: string;
  propertyLabel: string;
  /** Absent : nouveau prêt. */
  loan?: DashboardLoan;
  /** Co-déclarants : un nouveau prêt d'un bien commun est créé aussi dans leur copie du bien. */
  coOwnerIds: string[];
}) {
  const coOwners = useCoOwners(loan ? [] : coOwnerIds, propertyLabel);
  const today = todayLocalIso();
  const [draft, setDraft] = useState<LoanDraft>(() => (loan ? loanDraftOf(loan.loan) : emptyLoanDraft(today)));
  const [ins, setIns] = useState<InsuranceDraft>(() => emptyInsuranceDraft(today));
  const { busy, error, run } = useSubmit(loan ? "Le prêt n'a pas été modifié. Réessaie." : "Le prêt n'a pas été ajouté. Réessaie.", onSaved, onClose);
  const read = readLoanDraft(draft);
  const insurance = loan ? null : readInsuranceDraft({ ...ins, start: draft.start }, true);
  const invalid = !read.fields || coOwners == null || (insurance != null && insurance.error != null) || (insurance != null && !insurance.period && (ins.label.trim() !== "" || ins.amount.trim() !== ""));

  const set = (patch: Partial<LoanDraft>) =>
    setDraft((d) => {
      const next = { ...d, ...patch };
      if (patch.start && !d.firstTouched) next.first = addMonths(patch.start, 1);
      return next;
    });

  let preview: ReactNode = null;
  if (read.fields) {
    const payment = previewPayment(read.fields);
    const premium = loan
      ? loanView({ id: loan.loan.id, ...read.fields }, [], loan.insurance_periods, today).current_insurance
      : insurance?.period ? previewInsurance(read.fields, insurance.period) : 0;
    const last = installmentDate(read.fields, read.fields.duration_months);
    preview = (
      <>
        <div className="pat-sum">
          <span>Mensualité{premium > 0 ? ", assurance comprise" : ""}</span>
          <Money value={payment + premium} currency={currency} decimals={2} />
        </div>
        <p className="pat-field-hint">
          {premium > 0 && <>dont assurance <Money value={premium} currency={currency} decimals={2} /> · </>}
          dernière échéance le {fmtDate(last)}
        </p>
      </>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (invalid || !read.fields) return;
    const fields = read.fields;
    if (loan) {
      const before = loanFieldsOf(loan.loan);
      void run(
        () => invoke("update_loan", { profileId, loanId: loan.loan.id, loan: fields }),
        () => writtenToast("Prêt modifié", () => invoke("update_loan", { profileId, loanId: loan.loan.id, loan: before }), onSaved),
      );
      return;
    }
    // Un prêt de bien commun est créé chez chaque propriétaire, sous un même
    // id : sa suppression les retire toutes.
    void run(
      () =>
        invoke<Loan>("add_loan", {
          profileId,
          loan: fields,
          targets: [{ profile_id: profileId, property_id: propertyId }, ...(coOwners ?? [])],
          insurance: insurance?.period ? [insurance.period] : [],
        }),
      (created) => writtenToast("Prêt ajouté", () => invoke("delete_loan", { profileId, loanId: created.id }), onSaved),
    );
  };

  const shownError = error ?? (draft.principal && draft.rate ? read.error ?? insurance?.error ?? null : null);
  return (
    <Sheet
      open
      onClose={onClose}
      title={loan ? "Modifier le prêt" : "Ajouter un prêt"}
      description={propertyLabel}
      dismissible={!busy}
      size="lg"
      footer={<Foot form="loan-form" busy={busy} disabled={invalid} label={loan ? "Enregistrer" : "Ajouter"} onClose={onClose} />}
    >
      <form id="loan-form" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        <label className="pat-field">
          <span>Nom du prêt</span>
          <input className="ui-input" type="text" autoComplete="off" value={draft.label} onChange={(e) => set({ label: e.target.value })} />
        </label>
        <Segmented<"amortissable" | "in_fine">
          label="Type de prêt"
          variant="ui"
          block
          value={draft.kind}
          onChange={(kind) => set({ kind })}
          options={[{ value: "amortissable", label: "Amortissable" }, { value: "in_fine", label: "In fine" }]}
        />
        <LoanTermsFields draft={draft} set={set} />
        <div className="pat-row2">
          <label className="pat-field">
            <span>Différé (mois)</span>
            <AmountInput className="ui-input" value={draft.deferral} onChange={(raw) => set({ deferral: raw })} />
          </label>
          {parseAmount(draft.deferral) > 0 && (
            <div className="pat-field">
              <span>Pendant le différé</span>
              <Segmented<"partiel" | "total">
                label="Type de différé"
                variant="ui"
                block
                value={draft.deferralKind}
                onChange={(deferralKind) => set({ deferralKind })}
                options={[{ value: "partiel", label: "Intérêts payés" }, { value: "total", label: "Rien payé" }]}
              />
            </div>
          )}
        </div>
        {!loan && <InsuranceFieldset draft={ins} onDraft={setIns} withDate={false} optional />}
        {preview}
        {!loan && coOwners != null && coOwners.length > 0 && <p className="pat-field-hint">Bien commun : le prêt est ajouté chez chaque propriétaire.</p>}
        {shownError && <p className="pat-field-error" role="alert">{shownError}</p>}
      </form>
    </Sheet>
  );
}

// ─── Corriger le restant dû ──────────────────────────────────────────────────

/** Le restant dû lu sur un relevé de la banque : l'échéancier est recalé à partir de sa date. */
export function AdjustmentSheet({ profileId, loan, currency, onClose, onSaved }: Common & { loan: DashboardLoan }) {
  const today = todayLocalIso();
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const { busy, error, run } = useSubmit("La correction n'a pas été enregistrée. Réessaie.", onSaved, onClose);
  const outstanding = parseAmount(amount);
  const refusal = Number.isFinite(outstanding) && date ? validateAdjustment(loan.loan, { date, outstanding }) : null;
  const invalid = !Number.isFinite(outstanding) || !date || date > today || refusal != null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    void run(
      () => invoke<LoanAdjustment>("add_loan_adjustment", { profileId, loanId: loan.loan.id, date, outstanding }),
      (created) =>
        writtenToast(`Restant dû du ${fmtDate(date)} enregistré`, () => invoke("delete_loan_adjustment", { profileId, adjustmentId: created.id }), onSaved),
    );
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Corriger le restant dû"
      description={loan.loan.label}
      dismissible={!busy}
      footer={<Foot form="loan-adjust" busy={busy} disabled={invalid} label="Enregistrer" onClose={onClose} />}
    >
      <form id="loan-adjust" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        <div className="pat-row2">
          <label className="pat-field">
            <span>Date du relevé de la banque</span>
            <input className="ui-input" type="date" value={date} min={loan.loan.start_date} max={today} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="pat-field">
            <span>Restant dû</span>
            <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} data-autofocus />
          </label>
        </div>
        {date && date >= loan.loan.start_date && (
          <p className="pat-field-hint">
            Selon l'échéancier : <Money value={loanCrdAt(loan, date)} currency={currency} decimals={2} /> au {fmtDate(date)}.
          </p>
        )}
        {(error ?? refusal) && <p className="pat-field-error" role="alert">{error ?? refusal}</p>}
      </form>
    </Sheet>
  );
}

// ─── Assurance ───────────────────────────────────────────────────────────────

/** « Changer d'assurance » (nouvelle période datée) ou corriger une période. */
export function InsuranceSheet({ profileId, loan, period, currency, onClose, onSaved }: Common & { loan: DashboardLoan; period?: LoanInsurancePeriod }) {
  const today = todayLocalIso();
  const [draft, setDraft] = useState<InsuranceDraft>(() => (period ? insuranceDraftOf(period) : emptyInsuranceDraft(today)));
  const { busy, error, run } = useSubmit("L'assurance n'a pas été enregistrée. Réessaie.", onSaved, onClose);
  const read = readInsuranceDraft(draft);
  const invalid = !read.period;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!read.period) return;
    const p = read.period;
    if (period) {
      const before = insuranceFieldsOf(period);
      void run(
        () => invoke("update_loan_insurance", { profileId, periodId: period.id, period: p }),
        () => writtenToast("Assurance modifiée", () => invoke("update_loan_insurance", { profileId, periodId: period.id, period: before }), onSaved),
      );
      return;
    }
    void run(
      () => invoke<LoanInsurancePeriod>("add_loan_insurance", { profileId, loanId: loan.loan.id, period: p }),
      (created) => writtenToast("Assurance enregistrée", () => invoke("delete_loan_insurance", { profileId, periodId: created.id }), onSaved),
    );
  };

  const premium = read.period ? previewInsurance(loan.loan, read.period) : null;
  return (
    <Sheet
      open
      onClose={onClose}
      title={period ? "Modifier l'assurance" : "Changer d'assurance"}
      description={loan.loan.label}
      dismissible={!busy}
      footer={<Foot form="loan-insurance" busy={busy} disabled={invalid} label="Enregistrer" onClose={onClose} />}
    >
      <form id="loan-insurance" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        <InsuranceFieldset draft={draft} onDraft={setDraft} withDate />
        {premium != null && (
          <p className="pat-field-hint">
            Assurance à la 1re échéance : <Money value={premium} currency={currency} decimals={2} />
          </p>
        )}
        {(error ?? (draft.amount && draft.label ? read.error : null)) && <p className="pat-field-error" role="alert">{error ?? read.error}</p>}
      </form>
    </Sheet>
  );
}

// ─── Suppressions ────────────────────────────────────────────────────────────

export function ConfirmSheet({
  title, body, confirmLabel, onConfirm, onClose, onSaved,
}: { title: string; body: ReactNode; confirmLabel: string; onConfirm: () => Promise<unknown>; onClose: () => void; onSaved: Common["onSaved"] }) {
  const { busy, error, run } = useSubmit("La suppression a échoué. Réessaie.", onSaved, onClose);
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="danger" icon="x" onClick={() => void run(onConfirm)} disabled={busy}>{busy ? "…" : confirmLabel}</Button>
        </div>
      }
    >
      <div className="pat-form">
        <p className="pat-field-hint">{body}</p>
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}
