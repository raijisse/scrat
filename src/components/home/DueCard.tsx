import { Fragment, useState, type ReactNode } from "react";
import type { Account, DueCoverage, DueOccurrence, Position, RecurringPlan } from "../../types";
import { AmountInput, Badge, Button, Card, CardHeader, IconButton, Money, useToast, type ToastOptions } from "../ui";
import { OwnerAvatar } from "../patrimoine/AccountCells";
import { confirmAllDue, confirmDue, skipDue, unskipDue } from "../../utils/plans";
import { applyOps, cashOp, deleteOp, inputValue, operationError, writtenToast } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { splitScopedId } from "../../ScopeContext";
import type { InterestDue } from "../../utils/interestDues";
import { fmtDate, fmtNumber } from "../../utils/format";
import { confirmedAll, dueKey, dueReady, dueRow, type DueEdit, type DueField, type DueRow } from "./dueRows";
import { useDeviceOwner } from "../../utils/seenInsights";
import "../patrimoine/patrimoine.css";
import "./DueCard.css";

/**
 * « À confirmer » : les échéances des versements programmés, proposées par
 * le serveur. Rien n'est enregistré sans un geste, et chaque geste est UNE
 * requête : Confirmer, « Pas cette fois », « Tout confirmer ». Cours, parts
 * et frais d'un achat se corrigent sur la ligne avant de confirmer. Une
 * échéance déjà dans un relevé (ou avant l'historique des parts) se passe.
 */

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
  /**
   * Étape du point : les échéances sont comptées dans la saisie et confirmées
   * avec le relevé (Enregistrer). Ni « Confirmer » ni « Tout confirmer » ;
   * corriger et « Pas cette fois » restent. Les corrections sont tenues par
   * l'étape (`edits`), qui en tire son pré-rempli.
   */
  included?: boolean;
  edits?: Record<string, DueEdit>;
  onEdits?: (next: Record<string, DueEdit>) => void;
  /** Intérêts de l'année passée des livrets, à écrire au 31/12 (S2, accueil). */
  interest?: InterestDue[];
}

/** Une ligne d'intérêts : l'estimation, ou le chiffre de la banque tapé. */
interface YearRow {
  due: InterestDue;
  account?: Account;
  owner?: string;
  amount: number;
  /** Montant tapé (chiffre de la banque) : plus d'« ≈ ». */
  typed: boolean;
}

const key = dueKey;

type Row = DueRow;
type Field = DueField;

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

export function DueCard({
  due, accounts, positions, plans, currency, isFoyer, disabled, onDone, phone, className, included = false, edits: held, onEdits,
  interest = [],
}: Props) {
  const [own, setOwn] = useState<Record<string, DueEdit>>({});
  const edits = held ?? own;
  const setEdits = (f: (e: Record<string, DueEdit>) => Record<string, DueEdit>) => (onEdits ? onEdits(f(edits)) : setOwn(f));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const { owner: me } = useDeviceOwner();
  // Intérêts : montant tapé (chiffre de la banque), et la correction ouverte.
  const [years, setYears] = useState<Record<string, { open: boolean; raw?: string }>>({});
  if (due.length === 0 && interest.length === 0) return null;

  // Foyer : les échéances de la personne de l'appareil d'abord (C2), chacune dans l'ordre des dates.
  const mine = (r: Row) => (r.owner && r.owner !== me ? 1 : 0);
  const rows = due.map((d) => dueRow(d, edits[key(d)], { accounts, positions, plans, isFoyer })).sort((a, b) => mine(a) - mine(b));
  const toConfirm = rows.filter((r) => !r.due.covered_by);
  const ready = dueReady;
  const yearRows: YearRow[] = interest
    .map((i) => {
      const raw = years[i.key]?.raw;
      const typed = raw != null && raw.trim() !== "";
      return {
        due: i, account: accounts.find((a) => a.id === i.accountId), owner: isFoyer ? splitScopedId(i.accountId)?.profileId : undefined,
        amount: typed ? parseAmount(raw) : i.amount, typed,
      };
    })
    .sort((a, b) => (a.owner && a.owner !== me ? 1 : 0) - (b.owner && b.owner !== me ? 1 : 0));
  const yearReady = (y: YearRow) => Number.isFinite(y.amount) && y.amount > 0;
  const count = toConfirm.length + yearRows.length;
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
  const target = (r: Pick<Row, "owner">) => (r.owner ? { profileId: r.owner } : {});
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
  const confirmYear = (y: YearRow) =>
    run(
      () => applyOps([cashOp("interets", { accountId: y.due.accountId, date: y.due.date, amount: y.amount })], target(y)),
      (done) => writtenToast(`Intérêts ${y.due.year} confirmés`, () => deleteOp(done[0].id, target(y)), onDone),
    );
  const confirmAll = () =>
    run(
      () => confirmAllDue(
        toConfirm.map((r) => ({ due: r.due, overrides: r.sent, profileId: r.owner })),
        yearRows.map((y) => ({ accountId: y.due.accountId, year: y.due.year, amount: y.amount, profileId: y.owner })),
      ),
      (done) =>
        writtenToast(
          confirmedAll(toConfirm.length, yearRows.map((y) => y.due.year)),
          async () => {
            // Les confirmées reviennent dans l'ordre envoyé : les échéances, puis les intérêts.
            const sent = [...toConfirm, ...yearRows];
            for (const [i, c] of [...done.entries()].reverse()) await deleteOp(c.operation.id, target(sent[i]));
          },
          onDone,
        ),
    );

  const all = !included && count >= 2 && (
    <Button
      variant="primary"
      icon="check"
      disabled={disabled || busy || !toConfirm.every(ready) || !yearRows.every(yearReady)}
      onClick={() => void confirmAll()}
    >
      Tout confirmer
    </Button>
  );

  return (
    <Card className={["due-card", phone && "due-card--phone", className].filter(Boolean).join(" ")} aria-busy={busy || undefined}>
      <CardHeader
        title={included ? "Inclus au relevé" : <>À confirmer {count > 0 && <Badge variant="soft">{count}</Badge>}</>}
        action={all || undefined}
      />
      <ul className="due-list">
        {yearRows.map((y) => {
          const k = y.due.key;
          const open = !!years[k]?.open;
          return (
            <li key={k} className={open ? "due-row due-row--open" : "due-row"}>
              <div className="due-main">
                <div className="due-title">
                  {y.owner && <OwnerAvatar profileId={y.owner} size={22} />}
                  <span>{y.account?.label ?? "Livret"}</span>
                </div>
                <div className="due-detail">
                  <span>{fmtDate(y.due.date)}</span> · <span>Intérêts {y.due.year}</span>
                </div>
              </div>
              <span className="due-amount">
                {!y.typed && <span className="due-approx">≈ </span>}
                {Number.isFinite(y.amount) ? <Money value={y.amount} currency={currency} decimals={2} /> : "—"}
              </span>
              <div className="due-actions">
                <IconButton
                  icon="pencil"
                  variant="ghost"
                  label="Corriger le montant"
                  pressed={open}
                  onClick={() => setYears((e) => ({ ...e, [k]: { ...e[k], open: !e[k]?.open } }))}
                />
                {/* Pas de « Pas cette fois » : le prochain relevé les contiendra. La place reste. */}
                <span className="due-placeholder" aria-hidden="true">
                  <Button variant="ghost" disabled tabIndex={-1}>Pas cette fois</Button>
                </span>
                <Button variant="secondary" icon="check" disabled={disabled || busy || !yearReady(y)} onClick={() => void confirmYear(y)}>
                  Confirmer
                </Button>
              </div>
              {open && (
                <div className="due-edit">
                  <label className="pat-field">
                    <span>Montant</span>
                    <AmountInput
                      className="ui-input"
                      value={years[k]?.raw ?? inputValue(y.due.amount, 2)}
                      onChange={(raw) => setYears((e) => ({ ...e, [k]: { open: true, raw } }))}
                      data-autofocus
                    />
                  </label>
                </div>
              )}
            </li>
          );
        })}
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
                  {/* Dans l'étape d'un compte, le compte est dit : la ligne nomme le programme. */}
                  <span>
                    {included
                      ? plans.find((p) => p.id === r.due.plan_id)?.label || (r.due.kind === "buy" ? "Achat programmé" : "Versement programmé")
                      : r.account?.label ?? "Compte"}
                  </span>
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
                {included ? null : covered ? (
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
                    <AmountInput className="ui-input" value={shown("price", 4)} onChange={(raw) => type(k, "price", raw)} data-autofocus />
                  </label>
                  <label className="pat-field">
                    <span>Parts</span>
                    <AmountInput className="ui-input" value={shown("shares", 6)} onChange={(raw) => type(k, "shares", raw)} />
                  </label>
                  <label className="pat-field">
                    <span>Frais</span>
                    <AmountInput className="ui-input" value={shown("fees", 2)} onChange={(raw) => type(k, "fees", raw)} />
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
