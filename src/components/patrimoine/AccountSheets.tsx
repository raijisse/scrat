import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "../../invoke-adapter";
import type { Account, AssetClass, Entry, PortfolioLine } from "../../types";
import { AmountInput, Button, Callout, Chip, enterToNextField, KeyValueList, Money, RichText, Sheet, useToast } from "../ui";
import { CLASS_LABELS } from "../../utils";
import { parseAmount } from "../../utils/parseAmount";
import { cashLabel, hasEuroFund } from "../../utils/cash";
import { todayLocalIso } from "../../utils/dates";
import { fmtDate, fmtNumber, fmtPct } from "../../utils/format";
import { frenchDay, valuationKind } from "../../utils/growth";
import { OPERATION_LABEL, sharesLabel, type Operation } from "../../utils/accountHistory";
import {
  applyOps, deleteCreated, deleteOp, inputValue, operationError, positionFixOp, releveOp, round2, settle, updateOp, writtenToast,
} from "../../utils/operations";
import type { Editing } from "./OperationSheet";
import { cashGapAmbiguous, regularMonthly, suggestCashContribution, suggestPortfolioContribution } from "../point/pointModel";

const NO_ENTRIES: Pick<Entry, "account_id" | "date" | "contribution">[] = [];

/** Pied standard d'une feuille : Annuler + action principale. */
function Foot({ form, label, disabled, onClose }: { form: string; label: string; disabled: boolean; onClose: () => void }) {
  return (
    <div className="pat-sheet-foot">
      <Button variant="ghost" onClick={onClose}>Annuler</Button>
      <Button variant="primary" type="submit" form={form} disabled={disabled}>{label}</Button>
    </div>
  );
}

/**
 * « Mettre à jour » : le relevé du compte en une opération — nouveau solde (ou
 * liquidités) et la part versée depuis le dernier relevé. L'écart non versé
 * est de l'intérêt ou de l'effet marché ; c'est ce qui remplace l'ancien
 * formulaire « Versement + Solde » des livrets (ux-d10). Ouverte sur un relevé
 * du journal, elle le modifie (ses lignes recomptées restent telles quelles).
 * « Dont versé » est proposé comme dans le point (audit F2 du 23/11/2026) :
 * un même relevé se compte de la même façon d'un écran à l'autre.
 */
export function UpdateBalanceSheet({
  account, cash: cashNow, lastDate, currency, onClose, onDone, profileId, editing, entries = NO_ENTRIES, hasLines = false,
}: {
  account: Account; cash: number; lastDate: string | null; currency: string; onClose: () => void; onDone: () => void | Promise<void>;
  /** Titulaire du compte en vue foyer ; profil courant sinon. */
  profileId?: string;
  editing?: Editing;
  /** Saisies (tous comptes) : le versement régulier d'un compte ambigu en vient. */
  entries?: Pick<Entry, "account_id" | "date" | "contribution">[];
  /** Le compte détient des lignes : on met à jour ses liquidités. */
  hasLines?: boolean;
}) {
  const today = todayLocalIso();
  const toast = useToast();
  const req = editing?.record.request.kind === "releve" ? editing.record.request : null;
  // En modification, les espèces d'avant le relevé : l'écart en part.
  const cash = editing ? round2(cashNow - editing.cashDelta) : cashNow;
  const [balance, setBalance] = useState(inputValue(req?.balance ?? cash, 2));
  const [versed, setVersed] = useState(req?.contribution ? inputValue(req.contribution, 2) : "");
  // Tant qu'on n'y touche pas, « Dont versé » suit le solde saisi (proposé).
  const [versedTouched, setVersedTouched] = useState(!!editing);
  const [date, setDate] = useState(req?.date ?? today);
  // Un versement PER non déductible le reste ; sinon, déductible par défaut.
  const [deductible, setDeductible] = useState(!req || !!req.deductible || !((req.contribution ?? 0) > 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const b = parseAmount(balance);
  const regular = useMemo(() => regularMonthly(entries, account.id, new Date()), [entries, account.id]);
  const asOf = date || today;
  const suggested = !Number.isFinite(b)
    ? 0
    : hasLines
      // Comme le point pour un compte à lignes : la hausse des liquidités est versée.
      ? suggestPortfolioContribution({ lastCash: cash, positions: [] }, b, [])
      : suggestCashContribution(
          { lastCash: cash, lastDate, ambiguous: cashGapAmbiguous(valuationKind(account), lastDate, asOf), regularMonthly: regular },
          b,
          asOf,
        ).contribution;
  const shownVersed = versedTouched ? versed : suggested === 0 ? "" : fmtNumber(suggested, { decimals: 2 });
  const v = shownVersed.trim() === "" ? 0 : parseAmount(shownVersed);
  const dateInvalid = !date || date > today || (lastDate != null && date < lastDate);
  const invalid = busy || !Number.isFinite(b) || b < 0 || !Number.isFinite(v) || dateInvalid;
  const gap = Number.isFinite(b) ? round2(b - cash) : 0;
  const isPer = account.envelope_type === "per";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    const op = releveOp({ accountId: account.id, date, balance: b, contribution: v, deductible: isPer && v > 0 && deductible });
    try {
      if (editing && req && op.kind === "releve") {
        const id = editing.record.id;
        await updateOp(id, { ...req, date, balance: op.balance, contribution: op.contribution, deductible: op.deductible }, { profileId, expectedCash: cashNow });
        toast.show(writtenToast(`Relevé du ${fmtDate(date)} modifié`, () => updateOp(id, req, { profileId }), onDone));
      } else {
        const created = await applyOps([op], { profileId, expectedCash: cashNow });
        toast.show(writtenToast(`Relevé du ${fmtDate(date)} enregistré`, () => deleteCreated(created, { profileId }), onDone));
      }
      await settle(onDone);
      onClose();
    } catch (err) {
      setError(operationError(err, "Le relevé n'a pas été enregistré. Réessaie."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={editing ? "Modifier le relevé" : hasLines ? `Mettre à jour ${hasEuroFund(account.envelope_type) ? "le fonds euros" : "les liquidités"}` : "Mettre à jour le solde"}
      description={account.label}
      dismissible={!busy}
      footer={<Foot form="update-form" label={busy ? "…" : "Enregistrer"} disabled={invalid} onClose={onClose} />}
    >
      <form id="update-form" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        <label className="pat-field">
          <span>{hasLines ? cashLabel(account.envelope_type) : "Solde"} au {frenchDay(date || today)}</span>
          <AmountInput className="ui-input" value={balance} onChange={(raw) => setBalance(raw)} data-autofocus onFocus={(e) => e.currentTarget.select()} enterKeyHint="next" />
          <span className="pat-field-hint">
            {lastDate ? <>Au {frenchDay(lastDate)} : </> : <>Actuel : </>}
            <Money value={cash} currency={currency} decimals={2} />
          </span>
        </label>
        {Math.abs(gap) >= 0.005 && (
          <Chip variant="neutral" num>
            <Money value={gap} currency={currency} decimals={2} signed /> d'écart
          </Chip>
        )}
        <label className="pat-field">
          <span>Dont versé depuis {lastDate ? `le ${frenchDay(lastDate)}` : "le dernier relevé"}</span>
          <AmountInput
            className="ui-input"
            signed
            value={shownVersed}
            onChange={(raw) => {
              setVersed(raw);
              setVersedTouched(true);
            }}
            enterKeyHint="next"
            placeholder="0,00"
          />
        </label>
        {isPer && v > 0 && (
          <label className="pat-check">
            <input type="checkbox" checked={deductible} onChange={(e) => setDeductible(e.target.checked)} />
            Versement déductible du revenu imposable
          </label>
        )}
        <label className="pat-field">
          <span>Date du relevé</span>
          <input className="ui-input" type="date" value={date} min={lastDate ?? undefined} max={today} onChange={(e) => setDate(e.target.value)} aria-invalid={dateInvalid || undefined} />
        </label>
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}

/** Une ligne de portefeuille : détail, et Acheter / Vendre / Corriger (ux-m16). */
export function PositionSheet({
  line, currency, canWrite, writeBlock, onClose, onAction, onDone, profileId,
}: {
  line: PortfolioLine;
  currency: string;
  canWrite: boolean;
  /** Bouton de remplacement quand on ne peut pas écrire (foyer). */
  writeBlock: ReactNode;
  onClose: () => void;
  onAction: (tab: "achat" | "vente") => void;
  onDone: () => void | Promise<void>;
  /** Titulaire du compte en vue foyer ; profil courant sinon. */
  profileId?: string;
}) {
  const p = line.position;
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [shares, setShares] = useState(inputValue(p.shares, 6));
  const [pru, setPru] = useState(inputValue(p.avg_cost, 4));
  const [cls, setCls] = useState<AssetClass | "">(p.asset_class ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = parseAmount(shares);
  const c = parseAmount(pru);
  const invalid = busy || !(n > 0) || !(c >= 0);
  const value = line.market_value ?? p.shares * p.avg_cost;
  // ISIN cherché par le serveur à l'ouverture (undefined = en cours).
  const [isin, setIsin] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    invoke<string | null>("get_isin", { ticker: p.ticker })
      .then((found) => live && setIsin(found ?? null))
      .catch(() => live && setIsin(null));
    return () => { live = false; };
  }, [p.ticker]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      const created = await applyOps([positionFixOp(p, { shares: n, avgCost: c, assetClass: cls })], { profileId });
      toast.show(writtenToast(`Ligne ${p.ticker} corrigée`, () => deleteCreated(created, { profileId }), onDone));
      await settle(onDone);
      onClose();
    } catch (err) {
      setError(operationError(err, "La ligne n'a pas été mise à jour."));
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={p.ticker}
      description={p.label}
      dismissible={!busy}
      footer={editing ? <Foot form="position-form" label={busy ? "…" : "Enregistrer"} disabled={invalid} onClose={() => setEditing(false)} /> : undefined}
    >
      {!editing ? (
        <div className="pat-form">
          <KeyValueList
            rows={[
              { label: "Parts", value: <span className="num">{fmtNumber(p.shares, { maxDecimals: 6 })}</span> },
              { label: "Prix de revient (PRU)", value: <Money value={p.avg_cost} currency={currency} decimals={2} /> },
              { label: "Cours", value: line.current_price != null ? <Money value={line.current_price} currency={currency} decimals={2} /> : "indisponible" },
              { label: "Valeur", value: <Money value={value} currency={currency} decimals={2} /> },
              {
                label: "Plus-value latente",
                value: line.unrealized_gain != null
                  ? <><Money value={line.unrealized_gain} currency={currency} signed tone="auto" />{line.unrealized_gain_pct != null && <span className="pat-muted"> · {fmtPct(line.unrealized_gain_pct, { signed: true })}</span>}</>
                  : "—",
              },
              { label: "Classe d'actifs", value: CLASS_LABELS[p.asset_class ?? "stocks"] },
              { label: "ISIN", value: isin === undefined ? "…" : isin ? <span className="pat-isin">{isin}</span> : "—" },
            ]}
          />
          {canWrite ? (
            <div className="pat-sheet-foot">
              <Button variant="ghost" icon="pencil" onClick={() => setEditing(true)}>Corriger</Button>
              <Button variant="secondary" icon="minus" onClick={() => onAction("vente")}>Vendre</Button>
              <Button variant="primary" icon="plus" onClick={() => onAction("achat")}>Acheter</Button>
            </div>
          ) : (
            <div className="pat-sheet-foot">{writeBlock}</div>
          )}
        </div>
      ) : (
        <form id="position-form" className="pat-form" onSubmit={save} noValidate>
          <Callout>Sans mouvement d'espèces. Pour un achat ou une vente : « Opération ».</Callout>
          <div className="pat-row2">
            <label className="pat-field"><span>Parts</span><AmountInput className="ui-input" value={shares} onChange={(raw) => setShares(raw)} data-autofocus /></label>
            <label className="pat-field"><span>Prix de revient (PRU)</span><AmountInput className="ui-input" value={pru} onChange={(raw) => setPru(raw)} /></label>
          </div>
          <label className="pat-field">
            <span>Classe d'actifs</span>
            <select className="ui-input" value={cls} onChange={(e) => setCls(e.target.value as AssetClass | "")}>
              <option value="">Automatique (Actions)</option>
              {(Object.keys(CLASS_LABELS) as AssetClass[]).map((k) => <option key={k} value={k}>{CLASS_LABELS[k]}</option>)}
            </select>
          </label>
          {error && <p className="pat-field-error" role="alert">{error}</p>}
        </form>
      )}
    </Sheet>
  );
}

/**
 * Une opération du journal : détail, puis Modifier / Supprimer. Une opération
 * enregistrée se modifie ou se supprime en une requête ; une saisie d'avant le
 * journal se supprime par l'ancienne route (la ressaisir la corrige).
 */
export function OperationDetailSheet({
  op, currency, canOperate, canWriteLegacy, writeBlock, profileId, onClose, onEdit, onDeleteEntry, onDone,
}: {
  op: Operation;
  currency: string;
  /** Écrire une opération : profil courant, ou titulaire en vue foyer. */
  canOperate: boolean;
  /** Supprimer une saisie ancienne : profil courant seulement. */
  canWriteLegacy: boolean;
  writeBlock: ReactNode;
  profileId?: string;
  onClose: () => void;
  /** Ouvre la modification ; absent : l'opération se supprime seulement. */
  onEdit?: () => void;
  onDeleteEntry: (entryId: string) => Promise<void>;
  onDone: () => void | Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const record = op.operation;
  const remove = async () => {
    if (!record && !op.entryId) return;
    if (!confirm) { setConfirm(true); return; }
    setBusy(true);
    setError(null);
    try {
      if (record) {
        await deleteOp(record.id, { profileId });
        await settle(onDone);
      } else {
        await onDeleteEntry(op.entryId!);
      }
      onClose();
    } catch (err) {
      setError(operationError(err, "La suppression a échoué."));
      setBusy(false);
    }
  };
  const deleteButton = (
    <Button variant="danger" icon="x" onClick={remove} disabled={busy}>{confirm ? "Confirmer la suppression" : "Supprimer l'opération"}</Button>
  );
  let actions: ReactNode;
  if (record) {
    actions = canOperate ? (
      <div className="pat-sheet-foot">
        {onEdit && <Button variant="secondary" icon="pencil" onClick={onEdit} disabled={busy}>Modifier</Button>}
        {deleteButton}
      </div>
    ) : <div className="pat-sheet-foot">{writeBlock}</div>;
  } else if (!op.entryId) {
    actions = <p className="pat-field-hint">Un mouvement de titres se corrige depuis la ligne (Positions › la ligne › Corriger).</p>;
  } else if (canWriteLegacy) {
    actions = (
      <>
        <p className="pat-field-hint">Saisie ancienne : supprime-la puis ressaisis-la.</p>
        <div className="pat-sheet-foot">{deleteButton}</div>
      </>
    );
  } else {
    actions = <div className="pat-sheet-foot">{writeBlock}</div>;
  }
  return (
    <Sheet open onClose={onClose} title={OPERATION_LABEL[op.kind]} description={fmtDate(op.date, "long")} dismissible={!busy}>
      <div className="pat-form">
        <KeyValueList
          rows={[
            ...(op.detail.length > 0 ? [{ label: "Détail", value: <RichText parts={op.detail} currency={currency} /> }] : []),
            ...(op.amount != null
              ? [{ label: "Montant", value: <Money value={op.amount} currency={currency} decimals={2} signed /> }]
              : op.shares != null ? [{ label: "Parts", value: <span className="num">{sharesLabel(op.shares)}</span> }] : []),
          ]}
        />
        {actions}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}

/** Objectif du compte : montant à atteindre, ou suppression. */
export function GoalSheet({ account, onClose, onDone }: { account: Account; onClose: () => void; onDone: () => void | Promise<void> }) {
  const [value, setValue] = useState(account.target > 0 ? inputValue(account.target, 2) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = parseAmount(value);
  const invalid = busy || !(v >= 0);
  const toast = useToast();
  const save = async (target: number) => {
    setBusy(true);
    setError(null);
    const before = account.target;
    try {
      await invoke("set_account_target", { accountId: account.id, target });
      toast.show(
        writtenToast(target > 0 ? "Objectif enregistré" : "Objectif retiré", () => invoke("set_account_target", { accountId: account.id, target: before }), onDone),
      );
      await settle(onDone);
      onClose();
    } catch {
      setError("L'objectif n'a pas été enregistré.");
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Objectif du compte"
      description={account.label}
      dismissible={!busy}
      footer={<Foot form="goal-form" label={busy ? "…" : "Enregistrer"} disabled={invalid} onClose={onClose} />}
    >
      <form id="goal-form" className="pat-form" onSubmit={(e) => { e.preventDefault(); if (!invalid) void save(v); }} noValidate>
        <label className="pat-field">
          <span>Solde à atteindre</span>
          <AmountInput className="ui-input" value={value} onChange={(raw) => setValue(raw)} data-autofocus placeholder="ex. 40 000" />
        </label>
        {account.target > 0 && (
          <div>
            <Button variant="ghost" icon="x" onClick={() => void save(0)} disabled={busy}>Retirer l'objectif</Button>
          </div>
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
