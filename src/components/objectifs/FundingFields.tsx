import { useState } from "react";
import type { LoanTerms, PropertyRef } from "../../types";
import { paymentFor, principalFor } from "../../utils/borrowing";
import { parseAmount } from "../../utils/parseAmount";
import { AmountInput, Button, Money, Segmented } from "../ui";

/** Ce que la feuille d'un bien finance. `NaN` : un champ vide ou illisible (la feuille refuse alors d'enregistrer). */
export interface Funding {
  notaryRate: number;
  loan: LoanTerms | null;
  sale: PropertyRef | null;
}

/** Un bien qu'on peut revendre, avec ce que sa revente rapporte au mois du projet. */
export interface SaleOption {
  ref: PropertyRef;
  label: string;
  resale: number;
}

interface Props {
  value: Funding;
  onChange: (next: Funding) => void;
  properties: SaleOption[];
  /** « juin 2029 » : le mois de la revente. */
  monthLabel: string;
  currency?: string;
}

const RATE_MAX = 0.2;
const MONTHS_MAX = 420;

/** Les règles du serveur (project_ops.rs) : frais entre 0 et 20 %. */
export const notaryInvalid = (rate: number) => !(rate >= 0 && rate <= RATE_MAX);

/** Crédit : durée 1 à 420 mois, taux 0 à 20 %, exactement un de mensualité / montant, positif. */
export function loanInvalid(loan: LoanTerms | null): boolean {
  if (!loan) return false;
  const one = loan.payment == null ? loan.principal : loan.payment;
  return (
    !(loan.rate >= 0 && loan.rate <= RATE_MAX) ||
    !(loan.months >= 1 && loan.months <= MONTHS_MAX) ||
    (loan.payment == null) === (loan.principal == null) ||
    !(one != null && one > 0)
  );
}

type Mode = "payment" | "principal";

/** 4 → « 4 », 3,25 → « 3,25 » : un nombre saisi, sans zéro de fin. */
const plain = (x: number) => String(Math.round(x * 1e4) / 1e4).replace(".", ",");
const raw = (s: string) => (s.trim() === "" ? NaN : parseAmount(s));
const key = (r: PropertyRef) => `${r.profile_id}:${r.property_id}`;

/**
 * Frais de notaire, revente d'un bien et crédit d'un projet Immobilier. Taux
 * saisis en %, durée en ans ; stockés en fraction et en mois.
 */
export function FundingFields({ value, onChange, properties, monthLabel, currency }: Props) {
  const [notary, setNotary] = useState(plain(value.notaryRate * 100));
  const [mode, setMode] = useState<Mode>(value.loan?.payment == null && value.loan?.principal != null ? "principal" : "payment");
  const [rate, setRate] = useState(value.loan ? plain(value.loan.rate * 100) : "");
  const [years, setYears] = useState(value.loan ? plain(value.loan.months / 12) : "");
  const [amount, setAmount] = useState(value.loan ? (value.loan.payment ?? value.loan.principal ?? "").toString().replace(".", ",") : "");

  const loanOf = (d: { mode: Mode; rate: string; years: string; amount: string }): LoanTerms => {
    const n = raw(d.amount);
    return {
      rate: Math.round(raw(d.rate) * 1e4) / 1e6,
      months: Math.round(raw(d.years) * 12),
      payment: d.mode === "payment" ? n : null,
      principal: d.mode === "principal" ? n : null,
    };
  };
  const draft = { mode, rate, years, amount };
  const setLoan = (patch: Partial<typeof draft>) => onChange({ ...value, loan: loanOf({ ...draft, ...patch }) });

  const loan = value.loan;
  const shown = loan && !loanInvalid(loan) ? loan : null;
  const result = shown
    ? shown.payment != null
      ? { label: "Emprunt", value: principalFor(shown.payment, shown.rate, shown.months) }
      : { label: "Mensualité", value: paymentFor(shown.principal!, shown.rate, shown.months) }
    : null;
  const sold = value.sale ? properties.find((p) => key(p.ref) === key(value.sale!)) : undefined;

  return (
    <>
      <label className="pat-field">
        <span>Frais de notaire</span>
        <span className="funding-unit">
          <input
            className="ui-input"
            inputMode="decimal"
            value={notary}
            onChange={(e) => {
              setNotary(e.target.value);
              onChange({ ...value, notaryRate: Math.round(raw(e.target.value) * 1e4) / 1e6 });
            }}
          />
          <span aria-hidden="true">%</span>
        </span>
      </label>

      {value.sale ? (
        <div className="project-part">
          <label className="pat-field">
            <span>Bien</span>
            <select
              className="ui-input"
              value={key(value.sale)}
              onChange={(e) => {
                const next = properties.find((p) => key(p.ref) === e.target.value);
                if (next) onChange({ ...value, sale: next.ref });
              }}
            >
              {!sold && <option value={key(value.sale)}>…</option>}
              {properties.map((p) => <option key={key(p.ref)} value={key(p.ref)}>{p.label}</option>)}
            </select>
          </label>
          {sold && (
            <p className="funding-result">
              En {monthLabel} : <Money value={sold.resale} currency={currency} />
            </p>
          )}
          <Button variant="ghost" icon="x" onClick={() => onChange({ ...value, sale: null })}>Retirer la revente</Button>
        </div>
      ) : (
        <div>
          <Button variant="ghost" disabled={properties.length === 0} onClick={() => onChange({ ...value, sale: properties[0].ref })}>+ Revente</Button>
        </div>
      )}

      {loan ? (
        <div className="project-part">
          <Segmented
            label="Crédit"
            variant="ui"
            block
            value={mode}
            options={[{ value: "payment", label: "Mensualité" }, { value: "principal", label: "Montant emprunté" }]}
            onChange={(m) => {
              setMode(m);
              setLoan({ mode: m });
            }}
          />
          <label className="pat-field">
            <span>{mode === "payment" ? "Mensualité" : "Montant emprunté"}</span>
            <AmountInput className="ui-input" value={amount} onChange={(r) => { setAmount(r); setLoan({ amount: r }); }} placeholder="0" />
          </label>
          <div className="pat-row2">
            <label className="pat-field">
              <span>Taux</span>
              <span className="funding-unit">
                <input className="ui-input" inputMode="decimal" value={rate} onChange={(e) => { setRate(e.target.value); setLoan({ rate: e.target.value }); }} />
                <span aria-hidden="true">%</span>
              </span>
            </label>
            <label className="pat-field">
              <span>Durée</span>
              <span className="funding-unit">
                <input className="ui-input" inputMode="decimal" value={years} onChange={(e) => { setYears(e.target.value); setLoan({ years: e.target.value }); }} />
                <span aria-hidden="true">ans</span>
              </span>
            </label>
          </div>
          {result && (
            <p className="funding-result">
              {result.label} <Money value={result.value} currency={currency} />
            </p>
          )}
          <Button variant="ghost" icon="x" onClick={() => onChange({ ...value, loan: null })}>Retirer le crédit</Button>
        </div>
      ) : (
        <div>
          <Button variant="ghost" onClick={() => onChange({ ...value, loan: loanOf(draft) })}>+ Crédit</Button>
        </div>
      )}
    </>
  );
}
