import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AmountInput, Callout, Card, Chip, InfoTip, Money } from "../ui";
import { propertyPath } from "../shell/routes";
import { fmtDate, fmtNumber, fmtPct } from "../../utils/format";
import { parseAmount } from "../../utils/parseAmount";
import {
  ceilingOverflow, habitualSuggestion, portfolioValue, sameShares, shareStep, suggestCashContribution, suggestCrd, suggestPortfolioContribution,
  stepLabels, type AwaitedIncome, type CashStep, type IncomeView, type PointStep, type PortfolioStep, type PropertyStep, type QuietStep,
} from "./pointModel";
import { StepMark } from "./PointChrome";
import type { StepValues } from "./pointWrites";
import type { Op } from "../../types";
import { cashOp, round2 } from "../../utils/operations";
import { cadenceLabel } from "../../utils/plans";
import { cashLabel } from "../../utils/cash";
import { initialPrices, needsTypedPrice, readPrices, withTypedPrices } from "./typedPrices";

// ─── Brouillons ──────────────────────────────────────────────────────────────

export type StepDraft =
  | { kind: "cash"; balance: string; contribution: string; touched: boolean }
  | { kind: "portfolio"; cash: string; contribution: string; touched: boolean; open: boolean; shares: string[]; prices?: string[] }
  | { kind: "property"; value: string; crd: string }
  /** « Sans mouvement » : les soldes corrigés (par étape de compte), la ligne ouverte. */
  | { kind: "quiet"; balances: Record<string, string>; open: string | null };

const amount = (n: number) => fmtNumber(n, { decimals: 2 });
const qty = (n: number) => fmtNumber(n, { maxDecimals: 8 });

/** Saisie pré-remplie : le dernier solde, les parts détenues, la dernière valeur et le
 *  dernier CRD (celui du prêt s'il y en a un). Enregistrer écrit exactement ces champs. */
export function initialDraft(step: PointStep): StepDraft {
  if (step.kind === "cash") return { kind: "cash", balance: amount(step.lastCash), contribution: amount(0), touched: false };
  if (step.kind === "portfolio") {
    return {
      kind: "portfolio",
      cash: amount(step.lastCash),
      contribution: amount(0),
      touched: false,
      open: false,
      shares: step.positions.map((p) => qty(p.shares)),
      prices: initialPrices(step.positions),
    };
  }
  if (step.kind === "quiet") return { kind: "quiet", balances: {}, open: null };
  return { kind: "property", value: amount(step.lastValue), crd: amount(suggestCrd(step)) };
}

/** Le brouillon a-t-il été modifié (quitter demande alors confirmation) ? */
export function isDirty(step: PointStep, draft: StepDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(initialDraft(step));
}

const num = (s: string) => parseAmount(s);

/** Lit le brouillon ; null si un montant est illisible. */
export function readDraft(step: PointStep, draft: StepDraft, today: string): StepValues | null {
  if (step.kind === "cash" && draft.kind === "cash") {
    const balance = num(draft.balance);
    if (!Number.isFinite(balance)) return null;
    const contribution = draft.touched ? num(draft.contribution) : suggestCashContribution(step, balance, today).contribution;
    if (!Number.isFinite(contribution)) return null;
    return { kind: "cash", balance, contribution };
  }
  if (step.kind === "portfolio" && draft.kind === "portfolio") {
    const cash = num(draft.cash);
    const shares = draft.shares.map(num);
    if (!Number.isFinite(cash) || shares.some((s) => !Number.isFinite(s) || s < 0)) return null;
    const contribution = draft.touched ? num(draft.contribution) : suggestPortfolioContribution(step, cash, shares);
    if (!Number.isFinite(contribution)) return null;
    const prices = readPrices(step.positions, draft.prices);
    if (!prices) return null;
    return { kind: "portfolio", cash, contribution, shares, prices };
  }
  if (step.kind === "property" && draft.kind === "property") {
    const value = num(draft.value);
    if (!Number.isFinite(value) || value < 0) return null;
    // Avec un prêt, l'échéancier fait foi : seule la valeur est saisie.
    if (step.loanCrd != null) return { kind: "property", value, crd: null };
    const crd = num(draft.crd);
    if (!Number.isFinite(crd) || crd < 0) return null;
    return { kind: "property", value, crd };
  }
  if (step.kind === "quiet" && draft.kind === "quiet") {
    // Une ligne non touchée : son dernier solde (rien n'a bougé) ; corrigée : l'écart est versé ou retiré.
    const lines = step.lines.map((l) => {
      const raw = draft.balances[l.key];
      const balance = raw != null ? num(raw) : l.lastCash;
      return { key: l.key, balance, contribution: suggestCashContribution(l, balance, today).contribution };
    });
    if (lines.some((l) => !Number.isFinite(l.balance) || !Number.isFinite(l.contribution))) return null;
    return { kind: "quiet", lines };
  }
  return null;
}

// ─── Champs ──────────────────────────────────────────────────────────────────

function Field({
  id,
  label,
  aside,
  main,
  value,
  onChange,
  inputRef,
  last = false,
  signed = false,
  children,
}: {
  id: string;
  label: ReactNode;
  aside?: ReactNode;
  main?: boolean;
  value: string;
  onChange: (raw: string) => void;
  inputRef?: React.Ref<HTMLInputElement>;
  /** Dernier champ de l'étape : seul lui enregistre sur Entrée (enterToNextField). */
  last?: boolean;
  /** Un retrait se saisit en négatif : bouton ± (AmountInput). */
  signed?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="pt-field">
      <div className="pt-label">
        <label htmlFor={id}>{label}</label>
        {aside && <span className="pt-label-aside">{aside}</span>}
      </div>
      <div className={main ? "pt-input pt-input--main" : "pt-input"}>
        <AmountInput
          ref={inputRef}
          id={id}
          signed={signed}
          value={value}
          onChange={(raw) => onChange(raw)}
          enterKeyHint={last ? "done" : "next"}
          onFocus={(e) => e.currentTarget.select()}
        />
        <span className="pt-cur" aria-hidden="true">€</span>
      </div>
      {children}
    </div>
  );
}

/** Met le focus sur le champ principal et sélectionne le pré-rempli : taper remplace. */
function useAutofocus(key: string) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, [key]);
  return ref;
}

// ─── Revenus attendus (intérêts S2, dividendes S4) ───────────────────────────

/** Ce que l'utilisateur fait d'un revenu attendu : le décocher, corriger son montant. */
export interface IncomeChoice {
  off?: boolean;
  raw?: string;
}
export type IncomeChoices = Record<string, IncomeChoice>;

/** Les revenus de l'étape tels que choisis : montant retenu, null si décoché ou illisible. */
export function incomeViews(items: AwaitedIncome[] | undefined, choices: IncomeChoices): IncomeView[] {
  return (items ?? []).map((item) => {
    const c = choices[item.key];
    if (c?.off) return { item, amount: null };
    const typed = c?.raw != null && c.raw.trim() !== "" ? num(c.raw) : item.amount;
    return { item, amount: Number.isFinite(typed) && typed > 0 ? round2(typed) : null };
  });
}

/** Les revenus à enregistrer avant le relevé : une opération Intérêts ou Dividende chacun. */
export function incomeOps(accountId: string, views: IncomeView[]): Op[] {
  return views.flatMap(({ item, amount }) =>
    amount == null ? [] : [cashOp(item.kind === "interest" ? "interets" : "dividende", { accountId, date: item.date, amount })],
  );
}

/** Une puce par revenu, cochée : décocher l'exclut ; le montant se corrige (chiffre de la banque). */
function IncomeChips({ items, choices, onChoices }: { items: AwaitedIncome[]; choices: IncomeChoices; onChoices: (c: IncomeChoices) => void }) {
  return (
    <div className="pt-incomes">
      {items.map((item) => {
        const c = choices[item.key] ?? {};
        const set = (next: IncomeChoice) => onChoices({ ...choices, [item.key]: { ...c, ...next } });
        return (
          <div key={item.key} className={c.off ? "pt-income pt-income--off" : "pt-income"}>
            <label className="pt-income-check">
              <input type="checkbox" checked={!c.off} onChange={(e) => set({ off: !e.target.checked })} />
              <span>{item.label}</span>
            </label>
            <span className="pt-income-amount">
              <AmountInput
                aria-label={`Montant : ${item.label}`}
                value={c.raw ?? amount(item.amount)}
                onChange={(raw) => set({ raw })}
                disabled={c.off}
                enterKeyHint="next"
                onFocus={(e) => e.currentTarget.select()}
              />
              <span className="pt-income-cur">€{item.kind === "dividend" ? " net" : ""}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

const was = (d: string | null) => (d ? `au ${fmtDate(d)}` : "dernier relevé");
const sinceLabel = (d: string | null) => (d ? `Dont versé depuis le ${fmtDate(d)}` : "Dont versé");

interface FormProps<S extends PointStep, D extends StepDraft> {
  step: S;
  draft: D;
  onDraft: (d: D) => void;
  today: string;
  currency: string;
  /** Revenus attendus de l'étape (`step.income`) : cochés ou non, montant corrigé. */
  choices?: IncomeChoices;
  onChoices?: (c: IncomeChoices) => void;
}

// ─── Compte sans positions ───────────────────────────────────────────────────

function cashHint(step: CashStep, ecart: number, contribution: number): ReactNode {
  // Rien en plus de ce qui est attendu (échéance, intérêts) : « Inchangé » se dirait d'un solde qui a bougé.
  if (ecart === 0 && contribution === 0) return step.recordedCash != null && step.recordedCash !== step.lastCash ? null : <span>Inchangé</span>;
  const rest = Math.round((ecart - contribution) * 100) / 100;
  const restLabel = step.valuation === "livrets" ? " d'intérêts" : " d'effet marché";
  if (rest === 0) {
    return <span>d'écart : compté comme {contribution >= 0 ? "versement" : "retrait"}</span>;
  }
  if (contribution === 0) {
    return <span>d'écart : rien de versé, tout en {step.valuation === "livrets" ? "intérêts" : "effet marché"}</span>;
  }
  return (
    <span>
      d'écart : <Money value={Math.abs(contribution)} decimals={2} /> {contribution >= 0 ? "versés" : "retirés"},{" "}
      <Money value={rest} decimals={2} signed tone={rest < 0 ? "neg" : "pos"} />
      {restLabel}
    </span>
  );
}

export function CashForm({
  step, draft, onDraft, today, currency, choices = {}, onChoices, onProgram,
}: FormProps<CashStep, Extract<StepDraft, { kind: "cash" }>> & {
  /** Un versement revient et rien n'est programmé sur le compte : le programmer (S1). */
  onProgram?: () => void;
}) {
  const ref = useAutofocus(step.key);
  const balance = num(draft.balance);
  const sugg = Number.isFinite(balance) ? suggestCashContribution(step, balance, today) : { ecart: 0, contribution: 0 };
  const contribution = draft.touched ? num(draft.contribution) : sugg.contribution;
  const shown = draft.touched ? draft.contribution : amount(sugg.contribution);
  // Compte ambigu sans versement régulier : rien n'est pré-rempli, le versement
  // habituel se propose et ne compte que si on l'accepte.
  const habitual = habitualSuggestion(step, today);
  const offer = !draft.touched && habitual > 0 && sugg.ecart !== 0;
  // Versement au-delà du plafond réglementaire : averti, jamais bloqué.
  const over = Number.isFinite(contribution) ? ceilingOverflow(step, contribution) : 0;
  return (
    <>
      <Field
        id={`pt-${step.key}-bal`}
        main
        label={`Solde au ${fmtDate(today)}`}
        aside={<>{was(step.lastDate)} : <Money value={step.recordedCash ?? step.lastCash} decimals={2} currency={currency} /></>}
        value={draft.balance}
        onChange={(raw) => onDraft({ ...draft, balance: raw })}
        inputRef={ref}
      >
        {step.income?.length && onChoices ? <IncomeChips items={step.income} choices={choices} onChoices={onChoices} /> : null}
        {Number.isFinite(balance) && (
          <div className="pt-hint">
            {sugg.ecart !== 0 && (
              <Chip variant="violet" num size="md">
                <Money value={sugg.ecart} decimals={2} signed currency={currency} />
              </Chip>
            )}
            {Number.isFinite(contribution) && cashHint(step, sugg.ecart, contribution)}
          </div>
        )}
        {step.recurring && onProgram && (
          <div className="pt-hint">
            <span className="pt-recurring">
              <Money value={step.recurring.amount} currency={currency} /> {cadenceLabel(step.recurring.every)}
            </span>
            <span aria-hidden="true">·</span>
            <button type="button" className="pt-link" onClick={onProgram}>
              Programmer
            </button>
          </div>
        )}
      </Field>
      <Field
        id={`pt-${step.key}-contrib`}
        signed
        label={sinceLabel(step.lastDate)}
        value={shown}
        onChange={(raw) => onDraft({ ...draft, contribution: raw, touched: true })}
        last
      >
        {offer && (
          <div className="pt-hint">
            <button
              type="button"
              className="pt-suggest"
              onClick={() => onDraft({ ...draft, contribution: amount(habitual), touched: true })}
            >
              Versement habituel ? <Money value={habitual} currency={currency} />
            </button>
          </div>
        )}
      </Field>
      <CeilingWarning step={step} over={over} currency={currency} />
    </>
  );
}

/** Versement au-delà du plafond réglementaire : averti, jamais bloqué (étape d'un compte, « Sans mouvement »). */
function CeilingWarning({ step, over, currency }: { step: Pick<CashStep, "ceiling">; over: number; currency: string }) {
  if (!(over > 0) || !step.ceiling) return null;
  return (
    <Callout tone="warn" icon="alert">
      {step.ceiling.basis === "deposits" ? (
        <>
          Versement au-delà du plafond de <Money value={step.ceiling.plafond} currency={currency} /> (de{" "}
          <Money value={over} currency={currency} />) : vérifie le montant.
        </>
      ) : (
        <>
          Solde au-delà du plafond de <Money value={step.ceiling.plafond} currency={currency} /> (de{" "}
          <Money value={over} currency={currency} />) : seuls les intérêts peuvent le dépasser.
        </>
      )}
    </Callout>
  );
}

// ─── Compte à positions ──────────────────────────────────────────────────────

function Stepper({
  id,
  label,
  value,
  step,
  onChange,
  last = false,
}: {
  id: string;
  label: string;
  value: string;
  step: number;
  onChange: (raw: string) => void;
  last?: boolean;
}) {
  const n = num(value);
  const bump = (d: number) => {
    const base = Number.isFinite(n) ? n : 0;
    const next = Math.max(0, Math.round((base + d) / step) * step);
    onChange(qty(Number(next.toFixed(8))));
  };
  return (
    <div className="pt-stepper">
      <button type="button" className="pt-stepper-btn" aria-label={`Une part de moins : ${label}`} onClick={() => bump(-step)}>
        −
      </button>
      <input
        id={id}
        className="pt-stepper-input num"
        type="text"
        inputMode="decimal"
        enterKeyHint={last ? "done" : "next"}
        autoComplete="off"
        aria-label={`Parts de ${label}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
      />
      <button type="button" className="pt-stepper-btn" aria-label={`Une part de plus : ${label}`} onClick={() => bump(step)}>
        +
      </button>
    </div>
  );
}

export function PortfolioForm({
  step, draft, onDraft, today, currency, choices = {}, onChoices,
}: FormProps<PortfolioStep, Extract<StepDraft, { kind: "portfolio" }>>) {
  const ref = useAutofocus(step.key);
  const cash = num(draft.cash);
  const shares = draft.shares.map(num);
  const readable = Number.isFinite(cash) && shares.every(Number.isFinite);
  const estimate = readable ? suggestPortfolioContribution(step, cash, shares) : 0;
  const shown = draft.touched ? draft.contribution : amount(estimate);
  // À la précision de saisie : la quantité relue (0,024) n'est pas « changée » face au stocké (0,023999…).
  const changed = draft.shares.some((s, i) => !Number.isFinite(num(s)) || !sameShares(num(s), step.positions[i].shares));
  return (
    <>
      <Field
        id={`pt-${step.key}-cash`}
        main
        label={`${cashLabel(step.envelope)} au ${fmtDate(today)}`}
        aside={<>{was(step.lastDate)} : <Money value={step.recordedCash ?? step.lastCash} decimals={2} currency={currency} /></>}
        value={draft.cash}
        onChange={(raw) => onDraft({ ...draft, cash: raw })}
        inputRef={ref}
      >
        {/* Dividendes non saisis : cochés, ils ne comptent pas dans le versé (S4). */}
        {step.income?.length && onChoices ? <IncomeChips items={step.income} choices={choices} onChoices={onChoices} /> : null}
        {!draft.open && (
          <div className="pt-hint">
            {estimate > 0 ? (
              <>
                <Chip variant="violet" num size="md">
                  <Money value={estimate} decimals={2} signed currency={currency} />
                </Chip>
                <span>versé ce mois-ci</span>
                <span className="u-faint">
                  · un dividende ?{" "}
                  <button type="button" className="pt-link" onClick={() => onDraft({ ...draft, open: true })}>
                    Le préciser
                  </button>
                </span>
              </>
            ) : (
              <button type="button" className="pt-link" onClick={() => onDraft({ ...draft, open: true })}>
                Un versement ce mois-ci ? Le préciser
              </button>
            )}
          </div>
        )}
      </Field>
      {draft.open && (
        <Field
          id={`pt-${step.key}-contrib`}
          signed
          label={sinceLabel(step.lastDate)}
          aside="un dividende n'en est pas"
          value={shown}
          onChange={(raw) => onDraft({ ...draft, contribution: raw, touched: true })}
        />
      )}

      <div className="pt-label pt-label--section">
        <span>Parts détenues</span>
        {changed ? (
          <button
            type="button"
            className="pt-link pt-link--muted"
            onClick={() => onDraft({ ...draft, shares: step.positions.map((p) => qty(p.shares)) })}
          >
            Rétablir
          </button>
        ) : (
          <span className="pt-label-aside">inchangées ?</span>
        )}
      </div>
      <Card className="pt-positions">
        {step.positions.map((p, i) => (
          <div key={p.id} className="pt-pos">
            <div className="pt-pos-text">
              <span className="pt-pos-ticker">{p.ticker}</span>
              <span className="pt-pos-sub">
                {p.label}
                {" · "}
                {p.manual ? "cours saisi" : p.price != null ? <Money value={p.price} decimals={2} currency={currency} /> : "sans cotation"}
              </span>
            </div>
            <Stepper
              id={`pt-${step.key}-pos-${i}`}
              label={p.ticker}
              value={draft.shares[i]}
              step={shareStep(p.shares)}
              onChange={(raw) => onDraft({ ...draft, shares: draft.shares.map((s, k) => (k === i ? raw : s)) })}
              last={i === step.positions.length - 1}
            />
          </div>
        ))}
      </Card>
      {step.positions.map((p, i) => needsTypedPrice(p) && (
        <Field
          key={`px-${p.id}`}
          id={`pt-${step.key}-px-${i}`}
          label={`Cours de ${p.ticker} au ${fmtDate(today)}`}
          aside={p.manual && p.price != null ? <>{was(p.manual)} : <Money value={p.price} decimals={2} currency={currency} /></> : undefined}
          value={draft.prices?.[i] ?? ""}
          onChange={(raw) => onDraft({ ...draft, prices: step.positions.map((_, k) => (k === i ? raw : draft.prices?.[k] ?? "")) })}
        />
      ))}
      <Card className="pt-total">
        <span className="u-muted">Valeur</span>
        {readable ? <Money value={portfolioValue(cash, withTypedPrices(step.positions, draft.prices), shares)} decimals={2} currency={currency} size="md" /> : <span>—</span>}
      </Card>
    </>
  );
}

// ─── Sans mouvement ──────────────────────────────────────────────────────────

/**
 * « Sans mouvement » (S3) : une ligne par compte, son solde affiché ; toucher
 * une ligne ouvre son solde à corriger. Rien de touché : « Rien n'a bougé »
 * relève chacun à son dernier solde.
 */
export function QuietForm({
  step, draft, onDraft, today, currency, isFoyer, memberOrder, names,
}: FormProps<QuietStep, Extract<StepDraft, { kind: "quiet" }>> & {
  isFoyer: boolean;
  memberOrder: string[];
  names: (id: string) => string;
}) {
  const labels = stepLabels(step.lines, isFoyer, names);
  return (
    <Card className="pt-quiet" as="ul" aria-label="Comptes sans mouvement">
      {step.lines.map((l, i) => {
        const raw = draft.balances[l.key];
        const edited = raw != null;
        const balance = edited ? num(raw) : l.lastCash;
        const ecart = Number.isFinite(balance) ? round2(balance - l.lastCash) : 0;
        // Corrigée, la ligne est un relevé comme un autre : l'écart est versé, le plafond se vérifie.
        const over = edited && Number.isFinite(balance) ? ceilingOverflow(l, suggestCashContribution(l, balance, today).contribution) : 0;
        const id = `pt-quiet-${l.key}`;
        return (
          <li key={l.key} className={edited ? "pt-quiet-row pt-quiet-row--open" : "pt-quiet-row"}>
            <button
              type="button"
              className="pt-quiet-line"
              aria-expanded={edited}
              onClick={() => onDraft({ ...draft, open: l.key, balances: edited ? draft.balances : { ...draft.balances, [l.key]: amount(l.lastCash) } })}
            >
              <StepMark step={l} names={names} memberOrder={memberOrder} isFoyer={isFoyer} size={28} />
              <span className="pt-quiet-text">
                <span className="pt-quiet-label">{labels[i]}</span>
                <span className="pt-quiet-sub">{was(l.lastDate)}</span>
              </span>
              <Money value={l.lastCash} decimals={2} currency={currency} className="pt-quiet-num" />
            </button>
            {edited && (
              <div className="pt-quiet-edit">
                <label htmlFor={id}>Solde au {fmtDate(today)}</label>
                <div className="pt-input">
                  <AmountInput
                    id={id}
                    value={raw}
                    onChange={(next) => onDraft({ ...draft, balances: { ...draft.balances, [l.key]: next } })}
                    autoFocus={draft.open === l.key}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <span className="pt-cur" aria-hidden="true">€</span>
                </div>
                {ecart !== 0 && (
                  <div className="pt-hint">
                    <Chip variant="violet" num size="md">
                      <Money value={ecart} decimals={2} signed currency={currency} />
                    </Chip>
                    <span>{ecart > 0 ? "versés" : "retirés"}</span>
                  </div>
                )}
                <CeilingWarning step={l} over={over} currency={currency} />
              </div>
            )}
          </li>
        );
      })}
    </Card>
  );
}

// ─── Bien immobilier ─────────────────────────────────────────────────────────

export function PropertyForm({
  step, draft, onDraft, today, currency, onLeaveTo,
}: FormProps<PropertyStep, Extract<StepDraft, { kind: "property" }>> & {
  /** Quitter le point vers `to` (confirmation si la saisie n'est pas enregistrée). */
  onLeaveTo?: (to: string) => void;
}) {
  const ref = useAutofocus(step.key);
  const loanLink = `${propertyPath(step.refs[0].id)}?pret=ajouter`;
  const value = num(draft.value);
  const crd = step.loanCrd ?? num(draft.crd);
  // Remboursé d'après la saisie seulement : sans prêt, rien n'est estimé.
  const repaid = step.loanCrd == null && Number.isFinite(crd) ? Math.round((step.lastCrd - crd) * 100) / 100 : 0;
  return (
    <>
      <Field
        id={`pt-${step.key}-value`}
        main
        label="Valeur estimée"
        aside={<>{was(step.lastDate)} : <Money value={step.lastValue} currency={currency} /></>}
        value={draft.value}
        onChange={(raw) => onDraft({ ...draft, value: raw })}
        inputRef={ref}
        last={step.loanCrd != null}
      />
      {step.loanCrd != null ? (
        <div className="pt-field">
          <div className="pt-label">
            <span>Capital restant dû</span>
            <span className="pt-label-aside">selon ton prêt</span>
          </div>
          <div className="pt-input pt-input--read">
            <Money value={step.loanCrd} currency={currency} />
          </div>
        </div>
      ) : (
      <Field
        id={`pt-${step.key}-crd`}
        label="Capital restant dû"
        aside={<>{was(step.lastDate)} : <Money value={step.lastCrd} currency={currency} /></>}
        value={draft.crd}
        onChange={(raw) => onDraft({ ...draft, crd: raw })}
        last
      >
        {repaid > 0 && (
          <div className="pt-hint">
            <Chip variant="violet" num size="md">
              {/* Montant remboursé, positif : « −953 € de capital remboursé » se contredisait. */}
              <Money value={repaid} currency={currency} />
            </Chip>
            <span>de capital remboursé <InfoTip label="Capital remboursé" text="Estimé d'après tes relevés : le restant dû du dernier relevé moins celui saisi." /></span>
          </div>
        )}
        <div className="pt-hint">
          <Link
            className="pt-link"
            to={loanLink}
            onClick={(e) => {
              if (!onLeaveTo) return;
              e.preventDefault();
              onLeaveTo(loanLink);
            }}
          >
            Ajouter le prêt
          </Link>
        </div>
      </Field>
      )}
      {step.lastDate === today && <p className="pt-hint">Remplace le relevé du {fmtDate(today)}.</p>}
      <Card className="pt-total">
        <span className="u-muted">
          {step.owners.length > 1 ? "Part du foyer" : "Ta part nette"} ({fmtPct(step.share * 100, { decimals: 0 })})
        </span>
        {Number.isFinite(value) && Number.isFinite(crd) ? (
          <Money value={step.share * (value - crd)} currency={currency} size="md" />
        ) : (
          <span>—</span>
        )}
      </Card>
    </>
  );
}
