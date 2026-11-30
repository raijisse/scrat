import { useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import type { Profile, UltimateTarget } from "../../types";
import { effortParts, goalSentence, goalTone, monthLabel, type GoalModel, type PaceTone } from "../../utils/objectives";
import { fmtDate } from "../../utils/format";
import { parseAmount } from "../../utils/parseAmount";
import { AmountInput, Avatar, Button, CardHeader, EmptyState, Field, Glyph, IconButton, Money, RichText } from "../ui";
import "./GoalHead.css";

/** « 206 545 / 250 000 € » : le premier chiffre coloré selon le rythme (goalTone). */
export function GoalFigures({ current, target, tone, currency, small = false }: {
  current: number; target: number; tone: PaceTone; currency: string; small?: boolean;
}) {
  return (
    <p className={small ? "lt-figures lt-figures--small" : "lt-figures"}>
      <Money value={current} currency={currency} size={small ? "sm" : "lg"} bare className={`lt-current lt-pace--${tone}`} />
      <span className="lt-of">
        / <Money value={target} currency={currency} />
      </span>
    </p>
  );
}

/** La phrase de l'objectif, sans le taux (il est dans la ligne Hypothèses), l'échéance, l'effort. */
export function GoalLines({ model, target, now, currency, who }: {
  model: GoalModel; target: UltimateTarget; now: Date; currency: string; who?: string | null;
}) {
  const s = goalSentence({ paceMonths: model.paceMonths, deadlineMonths: model.deadlineMonths, rate: null, now, how: false });
  return (
    <div className="lt-lines">
      <p className={`lt-sentence lt-sentence--${s.tone}`}>
        <Glyph name={s.tone === "late" || s.tone === "none" ? "alert" : s.tone === "reached" ? "checkc" : "clock"} size={16} />
        <span>{s.text}</span>
      </p>
      {target.target_date && <p className="lt-sub">Échéance : {fmtDate(target.target_date, "long")}</p>}
      {model.effort && (
        <p className="lt-sub">
          <RichText parts={effortParts(model.effort, who)} currency={currency} />
        </p>
      )}
    </div>
  );
}

function TargetForm({ initial, onDone, onCancel, currency }: {
  initial: UltimateTarget | null; onDone: () => void; onCancel: () => void; currency: string;
}) {
  const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
  const [date, setDate] = useState(initial?.target_date ?? "");
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
      onDone();
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = parseAmount(amount);
    if (!Number.isFinite(value) || value <= 0) return;
    void run(() => invoke("set_ultimate_target", { amount: value, targetDate: date || null }));
  };
  return (
    <form className="goal-form" onSubmit={submit}>
      <Field label="Montant cible">
        <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} placeholder="500 000" autoFocus required />
      </Field>
      <Field label="Date cible (facultatif)">
        <input type="date" className="ui-input" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      {confirmClear && initial ? (
        <div className="goal-confirm" role="group" aria-label="Confirmer la suppression de l'objectif long terme">
          <p className="goal-confirm-text">
            Supprimer l'objectif de <Money value={initial.amount} currency={currency} /> ?
          </p>
          <div className="goal-confirm-actions">
            <Button variant="ghost" onClick={() => setConfirmClear(false)} disabled={busy}>
              Annuler
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => void run(() => invoke("clear_ultimate_target"))}>
              Supprimer
            </Button>
          </div>
        </div>
      ) : (
        <div className="goal-form-actions">
          {initial && (
            <Button variant="ghost" className="goal-form-delete" onClick={() => setConfirmClear(true)} disabled={busy}>
              Supprimer l'objectif
            </Button>
          )}
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Annuler
          </Button>
          <Button variant="primary" type="submit" disabled={busy}>
            {initial ? "Enregistrer" : "Définir"}
          </Button>
        </div>
      )}
    </form>
  );
}

/** Profil : l'objectif long terme en tête de la carte, un seul « Modifier ». */
export function ProfileGoalHead({ target, model, currency, readOnly, onTargetSet, now }: {
  target: UltimateTarget | null; model: GoalModel | null; currency: string; readOnly: boolean; onTargetSet: () => void; now: Date;
}) {
  const [editing, setEditing] = useState(false);
  const done = () => {
    setEditing(false);
    onTargetSet();
  };
  return (
    <>
      <CardHeader
        title="Objectif long terme"
        action={target && !editing ? (
          <Button variant="ghost" onClick={() => setEditing(true)} disabled={readOnly}>
            Modifier
          </Button>
        ) : undefined}
      />
      {editing ? (
        <TargetForm initial={target} onDone={done} onCancel={() => setEditing(false)} currency={currency} />
      ) : !target || !model ? (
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
      ) : (
        <div className="lt-head">
          <GoalFigures current={model.current} target={model.target} tone={goalTone(model)} currency={currency} />
          <GoalLines model={model} target={target} now={now} currency={currency} who={null} />
        </div>
      )}
    </>
  );
}

export interface FoyerGoalLine {
  member: Profile;
  /** Données du membre lues (useMemberData). */
  loaded: boolean;
  target: UltimateTarget | null;
  model: GoalModel | null;
}

const WORST: PaceTone[] = ["far", "near", "ok"];

/** Foyer : l'ensemble en tête, puis une ligne par personne ; l'édition passe par le profil. */
export function FoyerGoalHead({ lines, joint, currency, chooseLabel, onChoose, now }: {
  lines: FoyerGoalLine[]; joint: number | null; currency: string; chooseLabel: string; onChoose: (profileId: string) => void; now: Date;
}) {
  const withGoal = lines.filter((l) => l.model && l.target);
  const tones = withGoal.map((l) => goalTone(l.model!));
  const tone = WORST.find((t) => tones.includes(t)) ?? "ok";
  const sumCurrent = withGoal.reduce((s, l) => s + l.model!.current, 0);
  const sumTarget = withGoal.reduce((s, l) => s + l.model!.target, 0);
  return (
    <>
      <CardHeader title="Objectifs long terme" />
      {withGoal.length > 1 && (
        <div className="lt-head">
          <GoalFigures current={sumCurrent} target={sumTarget} tone={tone} currency={currency} />
          <p className="lt-sentence">
            <Glyph name={joint === 0 ? "checkc" : joint == null ? "alert" : "clock"} size={16} />
            <span>
              {joint === 0 ? "Ensemble : objectif atteint." : joint == null ? "Ensemble : hors d'atteinte." : `Ensemble atteint vers ${monthLabel(now, joint)}.`}
            </span>
          </p>
        </div>
      )}
      <ul className="lt-people">
        {lines.map(({ member: m, loaded, target, model }, i) => (
          <li key={m.id} className="lt-person" aria-label={`Objectif de ${m.name}`}>
            <div className="lt-person-top">
              <Avatar name={m.name} size={22} variant={i === 0 ? "solid" : "soft"} />
              <span className="lt-person-name">{m.name}</span>
              {model && <GoalFigures current={model.current} target={model.target} tone={goalTone(model)} currency={currency} small />}
              <IconButton icon="pencil" variant="ghost" label={`Modifier celui de ${m.name}`} onClick={() => onChoose(m.id)} />
            </div>
            {!loaded ? (
              <p className="lt-sub">Lecture…</p>
            ) : !model || !target ? (
              <p className="lt-sub">
                Pas d'objectif long terme.{" "}
                <button type="button" className="ui-link" onClick={() => onChoose(m.id)}>
                  {chooseLabel} pour en définir un
                </button>
              </p>
            ) : (
              <GoalLines model={model} target={target} now={now} currency={currency} who={m.name} />
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
