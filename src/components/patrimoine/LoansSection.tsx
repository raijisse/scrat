import { useState, type ReactNode } from "react";
import { invoke } from "../../invoke-adapter";
import { splitScopedId } from "../../ScopeContext";
import type { DashboardLoan, LoanAdjustment, LoanInsurancePeriod } from "../../types";
import { fmtDate } from "../../utils/format";
import { fmtSince } from "../../utils/perfDisplay";
import { Button, Card, CardHeader, Chip, DataTable, IconButton, Money, Pct, WithInfo, type Column } from "../ui";
import { AdjustmentSheet, ConfirmSheet, InsuranceSheet, LoanFormSheet } from "./LoanSheets";
import { durationLabel, scheduleByYear, type ScheduleRow } from "./loanModel";
import "./loans.css";

/**
 * Fiche bien › prêts : une carte par prêt (mensualité assurance comprise,
 * fin, restant dû du jour, capital remboursé, coût total), ses assurances et
 * corrections, et l'échéancier par année (l'année en cours dépliée).
 */

/**
 * En foyer, les ids d'un prêt portent le profil (« camille:… ») ; une écriture
 * se fait chez le titulaire, avec ses ids à lui. En vue profil : inchangé.
 */
const localTo = (profileId: string) => (id: string) => {
  const s = splitScopedId(id);
  return s && s.profileId === profileId ? s.localId : id;
};

export function localLoan(l: DashboardLoan, profileId: string): DashboardLoan {
  const local = localTo(profileId);
  const id = local(l.loan.id);
  if (id === l.loan.id) return l;
  return {
    ...l,
    loan: { ...l.loan, id, ...(l.loan.property_id ? { property_id: local(l.loan.property_id) } : {}) },
    adjustments: l.adjustments.map((a) => ({ ...a, id: local(a.id), loan_id: id })),
    insurance_periods: l.insurance_periods.map((x) => ({ ...x, id: local(x.id), loan_id: id })),
    view: { ...l.view, loan_id: id },
  };
}

type Open =
  | { kind: "add" }
  | { kind: "edit"; loan: DashboardLoan }
  | { kind: "adjust"; loan: DashboardLoan }
  | { kind: "insurance"; loan: DashboardLoan; period?: LoanInsurancePeriod }
  | { kind: "delete"; loan: DashboardLoan }
  | { kind: "delete-adjustment"; loan: DashboardLoan; adjustment: LoanAdjustment }
  | { kind: "delete-insurance"; loan: DashboardLoan; period: LoanInsurancePeriod };

interface Props {
  loans: DashboardLoan[];
  currency: string;
  /** Profil qui reçoit les écritures (périmètre profil : ids non préfixés) et le bien ; null : lecture seule. */
  write: { profileId: string; propertyId: string } | null;
  /** Ce qui remplace les actions sans écriture possible ; rien quand l'en-tête
   *  de la page porte déjà le bouton (fiche bien en foyer). */
  writeBlock?: ReactNode;
  propertyLabel: string;
  /** Restant dû du bien : sans prêt détaillé, un CRD saisi n'est pas « aucun prêt ». */
  crd?: number;
  /** Le bandeau de la fiche montre déjà restant dû et capital remboursé du bien. */
  totalsShown?: boolean;
  /** Co-déclarants du profil : un bien commun reçoit le prêt dans chaque copie. */
  coOwnerIds: string[];
  today: string;
  /** Ouvrir l'ajout d'un prêt dès l'arrivée (lien « Ajoute le prêt » du point). */
  openAdd?: boolean;
  onSaved: () => void | Promise<void>;
}

export function LoansSection({ loans, currency, write, writeBlock, propertyLabel, crd = 0, totalsShown = false, coOwnerIds, today, openAdd, onSaved }: Props) {
  const [open, setOpen] = useState<Open | null>(() => (openAdd && write ? { kind: "add" } : null));
  const close = () => setOpen(null);
  const profileId = write?.profileId ?? "";
  // Ids du titulaire : les feuilles et suppressions écrivent chez lui.
  const target = open && "loan" in open ? localLoan(open.loan, profileId) : null;
  const local = localTo(profileId);

  const add = write ? <Button icon="plus" onClick={() => setOpen({ kind: "add" })}>Ajouter un prêt</Button> : writeBlock;
  return (
    <section className="loan-section" aria-label="Prêts">
      <div className="loan-section-head">
        <h2 className="loan-section-title">{loans.length > 1 ? "Prêts" : "Prêt"}</h2>
        {loans.length > 0 && add}
      </div>
      {loans.length === 0 ? (
        <Card className="loan-empty">
          <p>{crd >= 0.5 ? "Prêt non détaillé." : "Aucun prêt."}</p>
          {add}
        </Card>
      ) : (
        loans.map((l) => (
          // Un seul prêt : ses totaux sont ceux du bandeau du bien, pas répétés.
          <LoanCard key={l.loan.id} l={l} currency={currency} today={today} canWrite={!!write} onOpen={setOpen} withTotals={!(totalsShown && loans.length === 1)} />
        ))
      )}

      {open && write && (open.kind === "add" || open.kind === "edit") && (
        <LoanFormSheet
          profileId={profileId}
          propertyId={write.propertyId}
          propertyLabel={propertyLabel}
          loan={open.kind === "edit" ? target ?? undefined : undefined}
          coOwnerIds={coOwnerIds}
          currency={currency}
          onClose={close}
          onSaved={onSaved}
        />
      )}
      {open?.kind === "adjust" && write && target && (
        <AdjustmentSheet profileId={profileId} loan={target} currency={currency} onClose={close} onSaved={onSaved} />
      )}
      {open?.kind === "insurance" && write && target && (
        <InsuranceSheet
          profileId={profileId}
          loan={target}
          period={open.period && target.insurance_periods.find((p) => p.id === local(open.period!.id))}
          currency={currency}
          onClose={close}
          onSaved={onSaved}
        />
      )}
      {open?.kind === "delete" && write && (
        <ConfirmSheet
          title={`Supprimer « ${open.loan.loan.label} » ?`}
          body="Ses assurances et corrections seront supprimées. Le restant dû reprendra celui de tes estimations."
          confirmLabel="Supprimer le prêt"
          onConfirm={() => invoke("delete_loan", { profileId, loanId: local(open.loan.loan.id) })}
          onClose={close}
          onSaved={onSaved}
        />
      )}
      {open?.kind === "delete-adjustment" && write && (
        <ConfirmSheet
          title="Retirer la correction ?"
          body={<>Restant dû constaté le {fmtDate(open.adjustment.date)} : <Money value={open.adjustment.outstanding} currency={currency} decimals={2} />.</>}
          confirmLabel="Retirer"
          onConfirm={() => invoke("delete_loan_adjustment", { profileId, adjustmentId: local(open.adjustment.id) })}
          onClose={close}
          onSaved={onSaved}
        />
      )}
      {open?.kind === "delete-insurance" && write && (
        <ConfirmSheet
          title={`Retirer l'assurance « ${open.period.label} » ?`}
          body={`En vigueur depuis le ${fmtDate(open.period.start_date)}.`}
          confirmLabel="Retirer"
          onConfirm={() => invoke("delete_loan_insurance", { profileId, periodId: local(open.period.id) })}
          onClose={close}
          onSaved={onSaved}
        />
      )}
    </section>
  );
}

/** « mai 2021 » : le jour du déblocage ne change aucune décision. */
const monthYear = (iso: string) => fmtSince(iso).replace(/^\S+ /, "");

/** La veille d'une date « AAAA-MM-JJ » : fin d'une période d'assurance remplacée. */
function dayBefore(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function premiumLabel(p: LoanInsurancePeriod, currency: string): ReactNode {
  return p.mode === "fixed"
    ? <><Money value={p.monthly ?? 0} currency={currency} decimals={2} />/mois</>
    : <><Pct value={p.annual_rate ?? 0} ratio decimals={2} />/an du restant dû</>;
}

function LoanCard({ l, currency, today, canWrite, onOpen, withTotals }: {
  l: DashboardLoan; currency: string; today: string; canWrite: boolean; onOpen: (o: Open) => void; withTotals: boolean;
}) {
  const v = l.view;
  const ended = v.end_date < today;
  const chips = [
    l.loan.annual_rate === 0 && "PTZ",
    l.loan.kind === "in_fine" && "In fine",
    l.loan.deferral_months > 0 && `Différé ${l.loan.deferral_months} mois`,
    ended && "Remboursé",
  ].filter(Boolean) as string[];
  const lastAdjustment = [...l.adjustments].sort((a, b) => a.date.localeCompare(b.date)).pop();
  const periods = [...l.insurance_periods].sort((a, b) => a.start_date.localeCompare(b.start_date));

  return (
    <Card className="loan-card">
      <CardHeader
        level={3}
        title={l.loan.label}
        sub={
          <>
            <Money value={l.loan.principal} currency={currency} /> à <Pct value={l.loan.annual_rate} ratio decimals={2} /> sur{" "}
            {durationLabel(l.loan.duration_months)} · depuis {monthYear(l.loan.start_date)}
          </>
        }
        action={chips.length > 0 ? <span className="loan-chips">{chips.map((c) => <Chip key={c} size="md">{c}</Chip>)}</span> : undefined}
      />
      <dl className="loan-kpis">
        <div>
          <dt className="label-micro">Mensualité</dt>
          <dd><Money value={ended ? 0 : v.monthly_payment + v.current_insurance} currency={currency} decimals={2} size="md" /></dd>
          {v.current_insurance > 0 && <dd className="loan-kpi-sub">dont assurance <Money value={v.current_insurance} currency={currency} decimals={2} /></dd>}
        </div>
        <div>
          <dt className="label-micro">Fin</dt>
          <dd className="loan-kpi-text">{fmtDate(v.end_date)}</dd>
        </div>
        {withTotals && (
          <>
            <div>
              <dt className="label-micro">Restant dû</dt>
              <dd><Money value={v.crd_today} currency={currency} size="md" /></dd>
            </div>
            <div>
              <dt className="label-micro">Capital remboursé</dt>
              <dd><Money value={v.capital_repaid} currency={currency} size="md" /></dd>
            </div>
          </>
        )}
        <div>
          <dt className="label-micro"><WithInfo info="Intérêts et assurance, sur toute la durée.">Coût du crédit</WithInfo></dt>
          <dd><Money value={v.total_cost} currency={currency} size="md" /></dd>
        </div>
      </dl>

      {(l.insurance_periods.length > 0 || l.adjustments.length > 0) && (
        <ul className="loan-list">
          {periods.map((p, i) => (
            <li key={p.id}>
              <span className="loan-list-main">
                {/* Une période remplacée dit sa fin : deux « depuis » laisseraient croire à deux assurances à la fois. */}
                <b>{p.label}</b> · {periods[i + 1] ? `jusqu'au ${fmtDate(dayBefore(periods[i + 1].start_date))}` : `depuis le ${fmtDate(p.start_date)}`} · {premiumLabel(p, currency)}
              </span>
              {canWrite && (
                <span className="loan-list-actions">
                  <IconButton icon="pencil" variant="ghost" label={`Modifier l'assurance ${p.label}`} onClick={() => onOpen({ kind: "insurance", loan: l, period: p })} />
                  <IconButton icon="x" variant="ghost" label={`Retirer l'assurance ${p.label}`} onClick={() => onOpen({ kind: "delete-insurance", loan: l, period: p })} />
                </span>
              )}
            </li>
          ))}
          {l.adjustments.map((a) => (
            <li key={a.id}>
              <span className="loan-list-main">
                Restant dû constaté le {fmtDate(a.date)} : <Money value={a.outstanding} currency={currency} decimals={2} />
              </span>
              {canWrite && (
                <span className="loan-list-actions">
                  <IconButton icon="x" variant="ghost" label={`Retirer la correction du ${fmtDate(a.date)}`} onClick={() => onOpen({ kind: "delete-adjustment", loan: l, adjustment: a })} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {canWrite && (
        <div className="loan-actions">
          <Button icon="pencil" onClick={() => onOpen({ kind: "edit", loan: l })}>Modifier</Button>
          <Button icon="refresh" onClick={() => onOpen({ kind: "adjust", loan: l })}>Corriger le restant dû</Button>
          <Button icon="shield" onClick={() => onOpen({ kind: "insurance", loan: l })}>Changer d'assurance</Button>
          <Button variant="ghost" icon="x" onClick={() => onOpen({ kind: "delete", loan: l })}>Supprimer</Button>
        </div>
      )}

      <Schedule l={l} currency={currency} today={today} recalibrated={lastAdjustment?.date ?? null} />
    </Card>
  );
}

function Schedule({ l, currency, today, recalibrated }: { l: DashboardLoan; currency: string; today: string; recalibrated: string | null }) {
  const years = scheduleByYear(l);
  const thisYear = Number(today.slice(0, 4));
  // Jusqu'à 40 ans d'échéances : seules les années dépliées rendent leur tableau.
  const [shown, setShown] = useState(() => new Set([thisYear]));
  const toggle = (year: number, open: boolean) =>
    setShown((s) => (open === s.has(year) ? s : new Set(open ? [...s, year] : [...s].filter((y) => y !== year))));
  const money = (v: number) => <Money value={v} currency={currency} decimals={2} />;
  const columns: Column<ScheduleRow>[] = [
    { key: "date", header: "Échéance", width: "22%", render: (r) => fmtDate(r.date) },
    { key: "mensualite", header: "Mensualité", numeric: true, width: "17%", render: (r) => money(r.payment + r.insurance) },
    { key: "capital", header: "Capital", numeric: true, width: "15%", hideBelow: "sm", render: (r) => money(r.principal) },
    { key: "interets", header: "Intérêts", numeric: true, width: "15%", hideBelow: "sm", render: (r) => money(r.interest) },
    { key: "assurance", header: "Assurance", numeric: true, width: "13%", hideBelow: "md", render: (r) => money(r.insurance) },
    { key: "crd", header: "Restant dû", numeric: true, width: "18%", render: (r) => money(r.crd) },
  ];
  return (
    <div className="loan-schedule">
      <h4 className="loan-schedule-title">Échéancier</h4>
      {recalibrated && <p className="pat-field-hint">Restant dû recalé sur ta correction du {fmtDate(recalibrated)}.</p>}
      {years.map((y) => (
        <details key={y.year} className="loan-year" open={shown.has(y.year)} onToggle={(e) => toggle(y.year, e.currentTarget.open)}>
          <summary>
            <span className="loan-year-label">{y.year}</span>
            <span className="loan-year-count">{y.rows.length} échéance{y.rows.length > 1 ? "s" : ""}</span>
            <span className="loan-year-paid">{money(y.paid)}</span>
            <span className="loan-year-crd">reste <Money value={y.crdEnd} currency={currency} /></span>
          </summary>
          {shown.has(y.year) && <DataTable columns={columns} rows={y.rows} rowKey={(r) => String(r.number)} caption={`Échéancier ${y.year}`} />}
        </details>
      ))}
    </div>
  );
}
