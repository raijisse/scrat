import { useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "../invoke-adapter";
import type { DashboardLoan, UltimateTarget, NetWorth, Projection, Property, PropertyUpdate } from "../types";
import { AmountInput, Button, Card, CardHeader, EmptyState, Field, Gauge, Glyph, IconButton, Money, RichText, withPct } from "./ui";
import { fmtDate, fmtPct } from "../utils/format";
import { parseAmount } from "../utils/parseAmount";
import { effortParts, goalModel, goalSentence, monthLabel, type GoalModel } from "../utils/objectives";
import type { LivretStream } from "../utils/livrets";
import "./UltimateTargetCard.css";

interface Props {
  ultimateTarget: UltimateTarget | null;
  netWorth: NetWorth | null;
  projection: Projection | null;
  properties: Property[];
  propertyUpdates: PropertyUpdate[];
  loans?: DashboardLoan[];
  /** Livrets réglementés : avec un taux supposé, ils gardent le leur. */
  livrets?: LivretStream[];
  onTargetSet: () => void;
  currency: string;
  /** Rendement supposé (null : rythme actuel) ; il se règle sur la carte Projection. */
  rate: number | null;
  /** Écriture impossible (hors ligne) : les contrôles se désactivent. */
  readOnly?: boolean;
  /** Titre de la carte ; absent quand la page le porte déjà (intercalaire de l'accueil). */
  title?: string;
  /** Effet des projets mois par mois (utils/projects.ts) : la date en tient compte. */
  projectsAdjust?: number[];
}

/** Une ligne « 2028 · 160 000 € », la dernière « 2031 · objectif atteint ». */
export function GoalCheckpoints({ model, currency, max = 5 }: { model: GoalModel; currency: string; max?: number }) {
  if (model.checkpoints.length === 0) return null;
  const shown = model.checkpoints.slice(0, max);
  return (
    <ol className="goal-cps" aria-label="Jalons">
      {shown.map((cp) => (
        <li key={cp.year} className={cp.reached ? "goal-cp goal-cp--reached" : "goal-cp"}>
          <span className="goal-cp-year num">{cp.year}</span>
          {cp.reached ? (
            <span className="goal-cp-val">
              <Glyph name="check" size={14} /> objectif atteint
            </span>
          ) : (
            <Money value={cp.projected} currency={currency} className="goal-cp-val" />
          )}
        </li>
      ))}
    </ol>
  );
}

/** La phrase unique de l'objectif (calc09), avec son pictogramme. */
export function GoalLine({ model, rate, now }: { model: GoalModel; rate: number | null; now: Date }) {
  const s = goalSentence({
    paceMonths: model.paceMonths,
    deadlineMonths: model.deadlineMonths,
    rate,
    rateLabel: rate ? `${fmtPct(rate, { ratio: true })}/an` : undefined,
    now,
  });
  return (
    <p className={`goal-line goal-line--${s.tone}`}>
      <Glyph name={s.tone === "late" || s.tone === "none" ? "alert" : s.tone === "reached" ? "checkc" : "clock"} size={16} />
      <span>{rate ? withPct(s.text, rate, { ratio: true }) : s.text}</span>
    </p>
  );
}

/** Sous la phrase : l'effort mensuel qui tient l'échéance (lot D, P1). `who` : le prénom en foyer. */
export function GoalEffort({ model, currency, who }: { model: GoalModel; currency: string; who?: string }) {
  if (!model.effort) return null;
  return (
    <p className="goal-effort">
      <RichText parts={effortParts(model.effort, who)} currency={currency} />
    </p>
  );
}

function TargetForm({
  initial,
  onDone,
  onCancel,
}: {
  initial?: UltimateTarget | null;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
  const [date, setDate] = useState(initial?.target_date ?? "");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = parseAmount(amount);
    if (!Number.isFinite(value) || value <= 0) return;
    setBusy(true);
    try {
      await invoke("set_ultimate_target", { amount: value, targetDate: date || null });
      onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="goal-form" onSubmit={submit}>
      <Field label="Montant cible">
        <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} placeholder="500 000" autoFocus required />
      </Field>
      <Field label="Date cible (facultatif)">
        <input type="date" className="ui-input" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="goal-form-actions">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
        <Button variant="primary" type="submit" disabled={busy}>
          {initial ? "Enregistrer" : "Définir"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Objectif long terme d'un profil : où il en est, une seule phrase sur la
 * date d'atteinte (« au rythme actuel » ou « avec X %/an »), les jalons, et
 * l'hypothèse de rendement — celle que suit aussi la courbe de projection.
 */
export function UltimateTargetCard({
  ultimateTarget, netWorth, projection, properties, propertyUpdates, loans, livrets, onTargetSet, currency, rate, readOnly, title, projectsAdjust,
}: Props) {
  const [editing, setEditing] = useState(false);
  // Suppression en deux temps : le ✕ demande confirmation dans la carte.
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [now] = useState(() => new Date());

  const head = (action?: ReactNode) =>
    title ? <CardHeader title={title} action={action} /> : action ? <div className="goal-head-actions">{action}</div> : null;

  if (!ultimateTarget) {
    return (
      <Card className="goal-card" data-tour="objectif-lt">
        {head()}
        {editing ? (
          <TargetForm onDone={() => { setEditing(false); onTargetSet(); }} onCancel={() => setEditing(false)} />
        ) : (
          <EmptyState
            compact
            icon="target"
            title="Pas encore d'objectif"
            action={
              <Button variant="primary" icon="plus" onClick={() => setEditing(true)} disabled={readOnly}>
                Définir un objectif long terme
              </Button>
            }
          />
        )}
      </Card>
    );
  }

  if (editing) {
    return (
      <Card className="goal-card" data-tour="objectif-lt">
        {head()}
        <TargetForm initial={ultimateTarget} onDone={() => { setEditing(false); onTargetSet(); }} onCancel={() => setEditing(false)} />
      </Card>
    );
  }

  const effectiveRate = rate && rate > 0 ? rate : null;
  const input = { target: ultimateTarget, netWorth, projection, properties, propertyUpdates, loans, rate: effectiveRate, livrets, now };
  const model = goalModel({ ...input, adjust: projectsAdjust });
  // Avec des projets, la date sans eux, une fois.
  const without = projectsAdjust?.length ? goalModel(input) : null;

  return (
    <Card className="goal-card" data-tour="objectif-lt">
      {head(
        <span className="goal-actions">
          <IconButton
            icon="pencil"
            variant="ghost"
            label="Modifier l'objectif long terme"
            onClick={() => setEditing(true)}
            disabled={readOnly}
          />
          <IconButton
            icon="x"
            variant="ghost"
            label="Supprimer l'objectif long terme"
            disabled={readOnly}
            aria-expanded={confirmClear}
            onClick={() => setConfirmClear(true)}
          />
        </span>,
      )}
      {confirmClear && (
        <div className="goal-confirm" role="group" aria-label="Confirmer la suppression de l'objectif long terme">
          <p className="goal-confirm-text">
            Supprimer l'objectif de <Money value={ultimateTarget.amount} currency={currency} /> ?
          </p>
          <div className="goal-confirm-actions">
            <Button variant="ghost" onClick={() => setConfirmClear(false)} disabled={clearing}>
              Annuler
            </Button>
            <Button
              variant="danger"
              disabled={clearing || readOnly}
              onClick={async () => {
                setClearing(true);
                try {
                  await invoke("clear_ultimate_target");
                  setConfirmClear(false);
                  onTargetSet();
                } finally {
                  setClearing(false);
                }
              }}
            >
              Supprimer
            </Button>
          </div>
        </div>
      )}
      <div className="goal-figures">
        <Money value={model.current} currency={currency} size="lg" />
        <span className="goal-of">
          sur <Money value={model.target} currency={currency} />
          {ultimateTarget.target_date && <> · {fmtDate(ultimateTarget.target_date, "long")}</>}
        </span>
        <span className="goal-pct num">{fmtPct(model.pct)}</span>
      </div>
      <Gauge value={model.pct} size={10} label="Progression vers l'objectif long terme" />
      <div className="goal-lines">
        <GoalLine model={model} rate={effectiveRate} now={now} />
        {without && without.paceMonths != null && without.paceMonths !== model.paceMonths && (
          <p className="goal-effort">{without.paceMonths === 0 ? "atteint" : monthLabel(now, without.paceMonths)} sans les projets</p>
        )}
        <GoalEffort model={model} currency={currency} />
      </div>
      <GoalCheckpoints model={model} currency={currency} />
    </Card>
  );
}
