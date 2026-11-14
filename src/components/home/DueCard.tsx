import { Fragment, useState, type ReactNode } from "react";
import type { Account, DueCoverage, DueOccurrence, PlanOverrides, Position, RecurringPlan } from "../../types";
import { AmountInput, Badge, Button, Card, CardHeader, IconButton, Money, useToast, type ToastOptions } from "../ui";
import { OwnerAvatar } from "../patrimoine/AccountCells";
import { splitScopedId } from "../../ScopeContext";
import { confirmAllDue, confirmDue, propose, skipDue, unskipDue } from "../../utils/plans";
import { deleteOp, inputValue, operationError, writtenToast } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { fmtDate, fmtNumber } from "../../utils/format";
import "../patrimoine/patrimoine.css";
import "./DueCard.css";

/**
 * « À confirmer » : les échéances des versements programmés, proposées par
 * le serveur. Rien n'est enregistré sans un geste, et chaque geste est UNE
 * requête : Confirmer, « Pas cette fois », « Tout confirmer ». Cours, parts
 * et frais d'un achat se corrigent sur la ligne avant de confirmer. Une
 * échéance déjà dans un relevé (ou avant l'historique des parts) se passe.
 */

type Field = "price" | "shares" | "fees";

interface Edit {
  open: boolean;
  /** Ce que l'utilisateur a tapé ; un champ non touché suit la proposition. */
  typed: Partial<Record<Field, string>>;
}

interface Props {
  due: DueOccurrence[];
  accounts: Account[];
  positions: Position[];
  plans: RecurringPlan[];
  currency: string;
  /** Vue foyer : chaque échéance part vers son titulaire (ids préfixés). */
  isFoyer: boolean;
  /** Lecture seule (hors ligne) : rien ne s'envoie. */
  disabled?: boolean;
  /** Après écriture : relire les données. */
  onDone: () => void | Promise<void>;
  phone?: boolean;
  className?: string;
}

const key = (d: DueOccurrence) => `${d.plan_id}|${d.date}`;

interface Row {
  due: DueOccurrence;
  account?: Account;
  line?: Position;
  /** Ce que Confirmer envoie : cours, parts et frais affichés. */
  sent: PlanOverrides;
  /** Proposition après corrections ; null : correction invalide. */
  view: DueOccurrence["proposal"] | null;
  error: string | null;
  /** Achat sans cours connu ni saisi : rien à confirmer encore. */
  needsPrice: boolean;
  owner?: string;
}

function rowOf(due: DueOccurrence, edit: Edit | undefined, o: Pick<Props, "accounts" | "positions" | "plans" | "isFoyer">): Row {
  const account = o.accounts.find((a) => a.id === due.account_id);
  const plan = o.plans.find((p) => p.id === due.plan_id);
  const line = due.proposal.position_id ? o.positions.find((p) => p.id === due.proposal.position_id) : undefined;
  const typed: PlanOverrides = {};
  for (const f of ["price", "shares", "fees"] as const) {
    const raw = edit?.typed[f];
    if (raw != null && raw.trim() !== "") typed[f] = parseAmount(raw);
  }
  let view: Row["view"] = due.proposal;
  let error: string | null = null;
  if (due.kind === "buy" && plan && account && Object.keys(typed).length > 0) {
    const p = due.proposal;
    const close = p.price != null && p.price_date ? { date: p.price_date, price: p.price } : null;
    try {
      view = propose(plan, account.envelope_type, close, typed);
    } catch (e) {
      view = null;
      error = (e as Error).message;
    }
  }
  const needsPrice = due.kind === "buy" && view != null && view.price == null && !(view.shares === 0);
  // Le serveur recalculerait sur son cache du moment (une clôture arrivée
  // depuis l'affichage) : on envoie ce qui est affiché.
  const sent = due.kind === "buy" && view?.price != null && view.shares != null
    ? { price: view.price, shares: view.shares, fees: view.fees }
    : typed;
  return { due, account, line, sent, view, error, needsPrice, owner: o.isFoyer ? splitScopedId(due.plan_id)?.profileId : undefined };
}

function coveredText(c: DueCoverage): string {
  if (c.kind === "statement" && c.date) return `dans le relevé du ${fmtDate(c.date)}`;
  return c.date ? `dans les parts du ${fmtDate(c.date)}` : "dans les parts de la ligne";
}

/** Les morceaux du détail, chacun insécable : la ligne se coupe entre eux. */
function details(r: Row, currency: string): ReactNode[] {
  const v = r.view;
  if (r.due.covered_by) return [coveredText(r.due.covered_by)];
  const sameDay = r.due.statement_same_day ? [<span key="w" className="due-warn">relevé le même jour</span>] : [];
  if (r.due.kind === "deposit") return ["Versement", ...sameDay];
  if (!v) return [<span key="e" className="due-error">{r.error}</span>];
  if (r.needsPrice) return [r.line?.ticker ?? "Achat", "cours à saisir", ...sameDay];
  if (!v.shares) return ["Versement seul", r.line?.ticker ?? "", ...sameDay];
  const price = v.price ?? 0;
  return [
    <>
      {fmtNumber(v.shares, { maxDecimals: 6 })} {Math.abs(v.shares) >= 2 ? "parts" : "part"}{r.line?.ticker ? ` ${r.line.ticker}` : ""} à{" "}
      <Money value={price} currency={currency} decimals={Math.abs(price) >= 1000 ? 0 : 2} />
    </>,
    ...(v.price_date && v.price_date !== r.due.date ? [`cours du ${fmtDate(v.price_date)}`] : []),
    ...(v.fees > 0 ? [<>frais <Money value={v.fees} currency={currency} decimals={2} /></>] : []),
    ...sameDay,
  ];
}

export function DueCard({ due, accounts, positions, plans, currency, isFoyer, disabled, onDone, phone, className }: Props) {
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  if (due.length === 0) return null;

  const rows = due.map((d) => rowOf(d, edits[key(d)], { accounts, positions, plans, isFoyer }));
  const toConfirm = rows.filter((r) => !r.due.covered_by);
  const ready = (r: Row) => r.view != null && !r.needsPrice;
  const run = async <T,>(write: () => Promise<T>, said: (result: T) => ToastOptions) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let result: T;
    try {
      result = await write();
    } catch (e) {
      setError(operationError(e, "Rien n'a été enregistré. Réessaie."));
      setBusy(false);
      return;
    }
    toast.show(said(result));
    try {
      await onDone();
    } finally {
      setBusy(false);
    }
  };
  const target = (r: Row) => (r.owner ? { profileId: r.owner } : {});
  const toggle = (k: string) => setEdits((e) => ({ ...e, [k]: { open: !e[k]?.open, typed: e[k]?.typed ?? {} } }));
  const type = (k: string, f: Field, raw: string) =>
    setEdits((e) => ({ ...e, [k]: { open: true, typed: { ...e[k]?.typed, [f]: raw } } }));
  const when = (r: Row) => `Échéance du ${fmtDate(r.due.date)}`;

  const confirmOne = (r: Row) =>
    run(
      () => confirmDue(r.due, r.sent, target(r)),
      (done) => writtenToast(`${when(r)} confirmée`, () => deleteOp(done.operation.id, target(r)), onDone),
    );
  const skipOne = (r: Row) =>
    run(
      () => skipDue(r.due, target(r)),
      () => writtenToast(`${when(r)} passée`, () => unskipDue(r.due, target(r)), onDone),
    );
  const confirmAll = () =>
    run(
      () => confirmAllDue(toConfirm.map((r) => ({ due: r.due, overrides: r.sent, profileId: r.owner }))),
      (done) =>
        writtenToast(
          `${toConfirm.length} échéances confirmées`,
          async () => {
            // Les confirmées reviennent dans l'ordre des lignes envoyées.
            for (const [i, c] of [...done.entries()].reverse()) await deleteOp(c.operation.id, target(toConfirm[i]));
          },
          onDone,
        ),
    );

  const all = toConfirm.length >= 2 && (
    <Button variant="primary" icon="check" disabled={disabled || busy || !toConfirm.every(ready)} onClick={() => void confirmAll()}>
      Tout confirmer
    </Button>
  );

  return (
    <Card className={["due-card", phone && "due-card--phone", className].filter(Boolean).join(" ")} aria-busy={busy || undefined}>
      <CardHeader
        title={<>À confirmer {toConfirm.length > 0 && <Badge variant="soft">{toConfirm.length}</Badge>}</>}
        action={all || undefined}
      />
      <ul className="due-list">
        {rows.map((r) => {
          const k = key(r.due);
          const edit = edits[k];
          const covered = !!r.due.covered_by;
          const open = r.due.kind === "buy" && !covered && (edit?.open || r.needsPrice);
          const shown = (f: Field, decimals: number) => edit?.typed[f] ?? inputValue(r.view?.[f] ?? null, decimals);
          return (
            <li key={k} className={open ? "due-row due-row--open" : "due-row"}>
              <div className="due-main">
                <div className="due-title">
                  {r.owner && <OwnerAvatar profileId={r.owner} size={22} />}
                  <span>{r.account?.label ?? "Compte"}</span>
                </div>
                <div className="due-detail">
                  {[fmtDate(r.due.date), ...details(r, currency)].map((part, i) => (
                    <Fragment key={i}>
                      {i > 0 && " · "}
                      <span>{part}</span>
                    </Fragment>
                  ))}
                </div>
              </div>
              <Money value={r.due.amount} currency={currency} decimals={2} className="due-amount" />
              <div className="due-actions">
                {r.due.kind === "buy" && !covered ? (
                  <IconButton icon="pencil" variant="ghost" label="Corriger cours, parts et frais" pressed={open} onClick={() => toggle(k)} disabled={r.needsPrice} />
                ) : (
                  // Même place que le crayon d'un achat : les montants restent alignés.
                  <span className="due-gap" aria-hidden="true" />
                )}
                <Button variant="ghost" disabled={disabled || busy} onClick={() => void skipOne(r)}>
                  Pas cette fois
                </Button>
                {covered ? (
                  // Déjà comptée : rien à confirmer ; la place reste, les montants restent alignés.
                  <span className="due-placeholder" aria-hidden="true">
                    <Button variant="secondary" icon="check" disabled tabIndex={-1}>Confirmer</Button>
                  </span>
                ) : (
                  <Button variant="secondary" icon="check" disabled={disabled || busy || !ready(r)} onClick={() => void confirmOne(r)}>
                    Confirmer
                  </Button>
                )}
              </div>
              {open && (
                <div className="due-edit">
                  <label className="pat-field">
                    <span>Cours</span>
                    <AmountInput className="pat-input" value={shown("price", 4)} onChange={(raw) => type(k, "price", raw)} data-autofocus />
                  </label>
                  <label className="pat-field">
                    <span>Parts</span>
                    <AmountInput className="pat-input" value={shown("shares", 6)} onChange={(raw) => type(k, "shares", raw)} />
                  </label>
                  <label className="pat-field">
                    <span>Frais</span>
                    <AmountInput className="pat-input" value={shown("fees", 2)} onChange={(raw) => type(k, "fees", raw)} />
                  </label>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="pat-field-error" role="alert">{error}</p>}
    </Card>
  );
}
