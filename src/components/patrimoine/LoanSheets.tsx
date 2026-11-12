import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "../../invoke-adapter";
import type { DashboardData, DashboardLoan, LoanInsurancePeriod, LoanTarget } from "../../types";
import { addMonths, installmentDate, loanView, previewInsurance, previewPayment, validateAdjustment } from "../../utils/loans";
import { loanCrdAt } from "../../utils/propertyEquity";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { fmtDate } from "../../utils/format";
import { operationError } from "../../utils/operations";
import { AmountInput, Button, Money, Segmented, Sheet } from "../ui";
import {
  coOwnerTargets, emptyInsuranceDraft, emptyLoanDraft, insuranceDraftOf, loanDraftOf, readInsuranceDraft, readLoanDraft,
  type InsuranceDraft, type LoanDraft,
} from "./loanModel";

/** Les copies d'un bien commun chez les co-déclarants (lues à l'ouverture) ; null pendant la lecture. */
function useCoOwners(ids: string[], label: string): LoanTarget[] | null {
  const [targets, setTargets] = useState<LoanTarget[] | null>(ids.length ? null : []);
  const key = ids.join("|");
  useEffect(() => {
    if (!key) return;
    let live = true;
    void Promise.allSettled(key.split("|").map((id) => invoke<DashboardData>("get_all_data", { profileId: id }).then((d) => [id, d] as const))).then((rs) => {
      if (!live) return;
      const members = Object.fromEntries(rs.flatMap((r) => (r.status === "fulfilled" && r.value[1] ? [r.value] : [])));
      setTargets(coOwnerTargets(label, members));
    });
    return () => {
      live = false;
    };
  }, [key, label]);
  return targets;
}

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

function useSubmit(fallback: string, onSaved: Common["onSaved"], onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (write: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await write();
      await onSaved();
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
          <input className="pat-input" type="text" autoComplete="off" placeholder="ex. Contrat de la banque" value={draft.label} onChange={(e) => onDraft({ ...draft, label: e.target.value })} />
        </label>
        {withDate && (
          <label className="pat-field">
            <span>Date d'effet</span>
            <input className="pat-input" type="date" value={draft.start} onChange={(e) => onDraft({ ...draft, start: e.target.value })} />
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
        <AmountInput className="pat-input" value={draft.amount} onChange={(raw) => onDraft({ ...draft, amount: raw })} placeholder={draft.mode === "fixed" ? "ex. 35" : "ex. 0,10"} />
      </label>
    </>
  );
}

// ─── Prêt ────────────────────────────────────────────────────────────────────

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
          {read.fields.kind === "in_fine" ? "intérêts seuls, capital à la dernière échéance" : "dernière échéance"} le {fmtDate(last)}
        </p>
      </>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (invalid || !read.fields) return;
    const fields = read.fields;
    void run(() =>
      loan
        ? invoke("update_loan", { profileId, loanId: loan.loan.id, loan: fields })
        : invoke("add_loan", {
            profileId,
            loan: fields,
            targets: [{ profile_id: profileId, property_id: propertyId }, ...(coOwners ?? [])],
            insurance: insurance?.period ? [insurance.period] : [],
          }),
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
      <form id="loan-form" className="pat-form" onSubmit={submit} noValidate>
        <label className="pat-field">
          <span>Nom du prêt</span>
          <input className="pat-input" type="text" autoComplete="off" value={draft.label} onChange={(e) => set({ label: e.target.value })} />
        </label>
        <Segmented<"amortissable" | "in_fine">
          label="Type de prêt"
          variant="ui"
          block
          value={draft.kind}
          onChange={(kind) => set({ kind })}
          options={[{ value: "amortissable", label: "Amortissable" }, { value: "in_fine", label: "In fine" }]}
        />
        <div className="pat-row2">
          <label className="pat-field">
            <span>Montant emprunté</span>
            <AmountInput className="pat-input" value={draft.principal} onChange={(raw) => set({ principal: raw })} placeholder="ex. 200 000" data-autofocus />
          </label>
          <label className="pat-field">
            <span>Taux annuel (%)</span>
            <AmountInput className="pat-input" value={draft.rate} onChange={(raw) => set({ rate: raw })} placeholder="ex. 3,5 · 0 pour un PTZ" />
          </label>
        </div>
        <div className="pat-row2 loan-row-keep">
          <label className="pat-field">
            <span>Durée</span>
            <AmountInput className="pat-input" value={draft.duration} onChange={(raw) => set({ duration: raw })} />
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
        <div className="pat-row2">
          <label className="pat-field">
            <span>Déblocage des fonds</span>
            <input className="pat-input" type="date" value={draft.start} onChange={(e) => set({ start: e.target.value })} />
          </label>
          <label className="pat-field">
            <span>Première échéance</span>
            <input className="pat-input" type="date" value={draft.first} min={draft.start} onChange={(e) => set({ first: e.target.value, firstTouched: true })} />
          </label>
        </div>
        <div className="pat-row2">
          <label className="pat-field">
            <span>Différé (mois)</span>
            <AmountInput className="pat-input" value={draft.deferral} onChange={(raw) => set({ deferral: raw })} />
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
    void run(() => invoke("add_loan_adjustment", { profileId, loanId: loan.loan.id, date, outstanding }));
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
      <form id="loan-adjust" className="pat-form" onSubmit={submit} noValidate>
        <div className="pat-row2">
          <label className="pat-field">
            <span>Date du relevé de la banque</span>
            <input className="pat-input" type="date" value={date} min={loan.loan.start_date} max={today} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="pat-field">
            <span>Restant dû</span>
            <AmountInput className="pat-input" value={amount} onChange={(raw) => setAmount(raw)} data-autofocus />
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
    void run(() =>
      period
        ? invoke("update_loan_insurance", { profileId, periodId: period.id, period: p })
        : invoke("add_loan_insurance", { profileId, loanId: loan.loan.id, period: p }),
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
      <form id="loan-insurance" className="pat-form" onSubmit={submit} noValidate>
        <InsuranceFieldset draft={draft} onDraft={setDraft} withDate />
        {premium != null && (
          <p className="pat-field-hint">
            Prime de la première échéance couverte : <Money value={premium} currency={currency} decimals={2} />. Les échéances d'avant gardent l'ancienne.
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
