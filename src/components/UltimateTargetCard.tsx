import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "../invoke-adapter";
import type { DashboardLoan, UltimateTarget, NetWorth, Projection, Property, PropertyUpdate } from "../types";
import { AmountInput, Button, Card, CardHeader, EmptyState, Gauge, Glyph, IconButton, InfoTip, Money, withPct } from "./ui";
import { PaceExclusionChip, type PaceExclusionItem } from "./PaceExclusionChip";
import { fmtDate, fmtPct } from "../utils/format";
import { parseAmount } from "../utils/parseAmount";
import { goalModel, goalSentence, type GoalModel } from "../utils/objectives";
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
  interestEnabled: boolean;
  interestRate: number;
  /** Écriture impossible (hors ligne) : les contrôles se désactivent. */
  readOnly?: boolean;
  /** Titre de la carte ; absent quand la page le porte déjà (intercalaire de l'accueil). */
  title?: string;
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
      <label className="goal-field">
        <span className="goal-field-label">Montant cible</span>
        <AmountInput className="form-input" value={amount} onChange={(raw) => setAmount(raw)} placeholder="500 000" autoFocus required />
      </label>
      <label className="goal-field">
        <span className="goal-field-label">Date cible (facultatif)</span>
        <input type="date" className="form-input" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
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
  ultimateTarget, netWorth, projection, properties, propertyUpdates, loans, livrets, onTargetSet, currency, interestEnabled, interestRate, readOnly, title,
}: Props) {
  const [interestOn, setInterestOn] = useState(interestEnabled);
  const [rate, setRate] = useState(interestRate);
  const [editing, setEditing] = useState(false);
  // Suppression en deux temps : le ✕ demande confirmation dans la carte.
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [now] = useState(() => new Date());

  // Re-synchronise sur les props (valeurs persistées) : changer de profil
  // recharge les données sans remonter la carte.
  useEffect(() => {
    setInterestOn(interestEnabled);
    setRate(interestRate);
  }, [interestEnabled, interestRate]);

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

  const effectiveRate = interestOn && rate > 0 ? rate : null;
  const model = goalModel({ target: ultimateTarget, netWorth, projection, properties, propertyUpdates, loans, rate: effectiveRate, livrets, now });
  const paceItems: PaceExclusionItem[] = (projection?.per_account ?? []).flatMap((a) =>
    (a.pace_months ?? []).map((pm) => ({ accountId: a.account_id, pm })),
  );
  const persistInterest = (enabled: boolean, r: number) => {
    void invoke("set_projection_interest", { enabled, rate: r }).then(() => onTargetSet());
  };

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
      <GoalLine model={model} rate={effectiveRate} now={now} />
      <PaceExclusionChip items={paceItems} currency={currency} onChange={onTargetSet} />

      <div className="goal-rate">
        <span className="goal-switch-line">
          <label className="goal-switch">
            <input
              type="checkbox"
              role="switch"
              checked={interestOn}
              disabled={readOnly}
              onChange={(e) => {
                const on = e.target.checked;
                setInterestOn(on);
                persistInterest(on, rate);
              }}
            />
            <span className="goal-switch-track" aria-hidden="true" />
            Rendement supposé
          </label>
          <InfoTip
            label="Rendement supposé"
            text={
              interestOn
                ? livrets?.length
                  ? "Placements au taux choisi, livrets à leur taux, hors immobilier."
                  : "Versements capitalisés au taux choisi, hors immobilier."
                : "Sans : rythme des 12 derniers mois, sans hypothèse de rendement."
            }
          />
        </span>
        {interestOn && (
          <span className="goal-slider">
            <input
              type="range"
              aria-label="Rendement annuel supposé des placements"
              min={0}
              max={8}
              step={0.5}
              value={rate * 100}
              disabled={readOnly}
              onChange={(e) => setRate(Number(e.target.value) / 100)}
              onPointerUp={() => persistInterest(true, rate)}
              onKeyUp={() => persistInterest(true, rate)}
            />
            <span className="goal-slider-val num">{fmtPct(rate, { ratio: true })}/an</span>
          </span>
        )}
      </div>
      <GoalCheckpoints model={model} currency={currency} />
    </Card>
  );
}
