import { useState } from "react";
import type { Account, PortfolioLine, RecurringPlan } from "../../types";
import { Button, Card, CardHeader, Chip, Glyph, Money, useToast } from "../ui";
import { ConfirmSheet } from "./LoanSheets";
import { dayLabel, fieldsOf, PlanSheet } from "./PlanSheet";
import { cadenceLabel, deletePlan, feeFor, isActive, savePlan } from "../../utils/plans";
import { operationError, settle, writtenToast } from "../../utils/operations";
import { todayLocalIso } from "../../utils/dates";
import "./plans.css";

/**
 * Fiche compte › « Programmés » : les versements et achats mensuels du
 * compte. Ajouter, modifier, mettre en pause, supprimer : une requête chacun.
 * Les échéances se confirment sur l'accueil. Sans plan, pas de carte : le
 * premier se programme depuis « Gérer le compte ».
 */

type Open = { kind: "add" } | { kind: "edit"; plan: RecurringPlan } | { kind: "delete"; plan: RecurringPlan };

interface Props {
  account: Account;
  plans: RecurringPlan[];
  lines: PortfolioLine[];
  currency: string;
  /** Écriture possible (le titulaire en vue foyer, via `profileId`). */
  canWrite: boolean;
  profileId?: string;
  onSaved: () => void | Promise<void>;
}

export function PlansCard({ account, plans, lines, currency, canWrite, profileId, onSaved }: Props) {
  const [open, setOpen] = useState<Open | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = todayLocalIso();
  const close = () => {
    setOpen(null);
    setError(null);
  };
  if (plans.length === 0) return null;

  const ticker = (p: RecurringPlan) => lines.find((l) => l.position.id === p.position_id)?.position.ticker ?? "Achat";
  const togglePause = async (plan: RecurringPlan) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await savePlan({ ...fieldsOf(plan), paused: !plan.paused }, { profileId, planId: plan.id });
      toast.show(
        writtenToast(plan.paused ? "Programme repris" : "Programme mis en pause", () => savePlan(fieldsOf(plan), { profileId, planId: plan.id }), onSaved),
      );
      await settle(onSaved);
      close();
    } catch (err) {
      setError(operationError(err, "Rien n'a été enregistré. Réessaie."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="plans-card">
      <CardHeader
        title="Programmés"
        action={canWrite ? <Button variant="secondary" icon="plus" onClick={() => setOpen({ kind: "add" })}>Ajouter</Button> : undefined}
      />
      <ul className="plans-list">
        {plans.map((p) => {
          const fee = p.kind === "buy" ? feeFor(p.fees, p.amount) : 0;
          const state = p.paused ? "En pause" : !isActive(p, today) ? "Terminé" : null;
          return (
            <li key={p.id}>
              <button type="button" className="plans-row" disabled={!canWrite} onClick={() => setOpen({ kind: "edit", plan: p })}>
                <span className="plans-main">
                  <span className="plans-title">{p.kind === "buy" ? ticker(p) : "Versement"}</span>
                  <span className="plans-sub">
                    {dayLabel(p.day_of_month)}
                    {(p.every_months ?? 1) !== 1 && <> · {cadenceLabel(p.every_months)}</>}
                    {fee > 0 && <> · frais <Money value={fee} currency={currency} decimals={2} /></>}
                  </span>
                </span>
                {state && <Chip size="sm">{state}</Chip>}
                <Money value={p.amount} currency={currency} decimals={2} className="plans-amount" />
                {canWrite && <Glyph name="right" size={16} />}
              </button>
            </li>
          );
        })}
      </ul>

      {open && open.kind !== "delete" && (
        <PlanSheet
          account={account}
          lines={lines}
          plan={open.kind === "edit" ? open.plan : undefined}
          currency={currency}
          profileId={profileId}
          onClose={close}
          onSaved={onSaved}
          extra={open.kind === "edit" && (
            <div className="plans-extra">
              <Button variant="secondary" icon={open.plan.paused ? "refresh" : "clock"} disabled={busy} onClick={() => void togglePause(open.plan)}>
                {open.plan.paused ? "Reprendre" : "Mettre en pause"}
              </Button>
              <Button variant="ghost" icon="x" disabled={busy} onClick={() => setOpen({ kind: "delete", plan: open.plan })}>Supprimer</Button>
              {error && <p className="pat-field-error" role="alert">{error}</p>}
            </div>
          )}
        />
      )}
      {open?.kind === "delete" && (
        <ConfirmSheet
          title="Supprimer le programme ?"
          body="Les opérations déjà confirmées restent au journal."
          confirmLabel="Supprimer"
          onConfirm={() => deletePlan(open.plan.id, { profileId })}
          onClose={close}
          onSaved={onSaved}
        />
      )}
    </Card>
  );
}
