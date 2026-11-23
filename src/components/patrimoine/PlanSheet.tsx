import { useState, type FormEvent, type ReactNode } from "react";
import type { Account, FeeModel, PlanFields, PlanKind, PortfolioLine, RecurringPlan } from "../../types";
import { AmountInput, Button, enterToNextField, Money, Segmented, Sheet, useToast } from "../ui";
import { deletePlan, feeFor, presetById, presetsFor, savePlan } from "../../utils/plans";
import { inputValue, operationError, settle, writtenToast } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";

/**
 * Programmer un versement ou un achat mensuel, ou le modifier : montant,
 * jour, ligne (achat) et frais (préréglage du courtier ou saisie libre). Une
 * requête par geste ; mettre en pause ou supprimer part de la fiche du plan.
 */

const CUSTOM = "";
const DAYS = [...Array.from({ length: 28 }, (_, i) => i + 1), 0];

export const dayLabel = (day: number) => (day === 0 ? "Fin de mois" : `Le ${day === 1 ? "1er" : day} du mois`);

/** Ce que l'on renvoie d'un plan enregistré (pause, reprise). */
export function fieldsOf(p: RecurringPlan): PlanFields {
  return {
    account_id: p.account_id, kind: p.kind, amount: p.amount, day_of_month: p.day_of_month, start_date: p.start_date,
    end_date: p.end_date ?? null, paused: p.paused, position_id: p.position_id ?? null, fees: p.fees, label: p.label,
  };
}

interface Props {
  account: Account;
  lines: PortfolioLine[];
  plan?: RecurringPlan;
  currency: string;
  /** Titulaire en vue foyer ; profil courant sinon. */
  profileId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** Actions du plan enregistré (pause, suppression), sous le formulaire. */
  extra?: ReactNode;
}

export function PlanSheet({ account, lines, plan, currency, profileId, onClose, onSaved, extra }: Props) {
  const canBuy = lines.length > 0;
  const [kind, setKind] = useState<PlanKind>(plan?.kind ?? (canBuy ? "buy" : "deposit"));
  const [amount, setAmount] = useState(inputValue(plan?.amount, 2));
  const [day, setDay] = useState(plan?.day_of_month ?? Math.min(+todayLocalIso().slice(8, 10), 28));
  const [positionId, setPositionId] = useState(plan?.position_id ?? lines[0]?.position.id ?? "");
  const presets = presetsFor(account, "buy");
  const kept = plan?.fees.preset && !presets.some((p) => p.id === plan.fees.preset) ? presetById(plan.fees.preset) : undefined;
  const options = kept ? [...presets, kept] : presets;
  const [preset, setPreset] = useState(plan?.kind === "buy" ? plan.fees.preset ?? CUSTOM : options[0]?.id ?? CUSTOM);
  const [fixed, setFixed] = useState(plan?.kind === "buy" && !plan.fees.preset ? inputValue(plan.fees.fixed, 2) : "");
  const [pct, setPct] = useState(plan?.kind === "buy" && !plan.fees.preset ? inputValue(plan.fees.pct * 100, 4) : "");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const x = parseAmount(amount);
  const f = fixed.trim() === "" ? 0 : parseAmount(fixed);
  const pc = pct.trim() === "" ? 0 : parseAmount(pct);
  const fees: FeeModel = kind === "deposit"
    // Un versement n'a pas de frais : on garde seulement le préréglage déjà choisi.
    ? { ...(plan?.kind === "deposit" && plan.fees.preset ? { preset: plan.fees.preset } : {}), fixed: 0, pct: 0, min: 0 }
    : preset !== CUSTOM
      ? { preset, fixed: 0, pct: 0, min: 0 }
      : { fixed: f, pct: pc / 100, min: plan?.kind === "buy" && !plan.fees.preset ? plan.fees.min : 0 };
  const feesInvalid = kind === "buy" && preset === CUSTOM && !(f >= 0 && pc >= 0 && pc < 100);
  const invalid = busy || !(x > 0) || (kind === "buy" && !positionId) || feesInvalid;
  const estimate = kind === "buy" && x > 0 && !feesInvalid ? feeFor(fees, x) : null;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    const fields: PlanFields = {
      account_id: account.id, kind, amount: x, day_of_month: day, start_date: plan?.start_date ?? todayLocalIso(),
      end_date: plan?.end_date ?? null, paused: plan?.paused ?? false, position_id: kind === "buy" ? positionId : null, fees,
      label: plan?.label ?? "",
    };
    try {
      const saved = await savePlan(fields, { profileId, planId: plan?.id });
      // Confirmé, et défait d'un geste : supprimé, ou rétabli tel qu'il était.
      toast.show(
        plan
          ? writtenToast("Programme modifié", () => savePlan(fieldsOf(plan), { profileId, planId: plan.id }), onSaved)
          : writtenToast("Programme enregistré", () => deletePlan(saved.id, { profileId }), onSaved),
      );
      await settle(onSaved);
      onClose();
    } catch (err) {
      setError(operationError(err, "Le plan n'a pas été enregistré. Réessaie."));
      setBusy(false);
    }
  };

  const field = (label: string, input: ReactNode, hint?: ReactNode) => (
    <label className="pat-field">
      <span>{label}</span>
      {input}
      {hint && <span className="pat-field-hint">{hint}</span>}
    </label>
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={plan ? "Modifier le programme" : "Programmer"}
      description={account.label}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="plan-form" disabled={invalid}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="plan-form" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        {canBuy && (
          <Segmented<PlanKind>
            label="Type"
            variant="ui"
            block
            value={kind}
            onChange={setKind}
            options={[{ value: "buy", label: "Achat" }, { value: "deposit", label: "Versement" }]}
          />
        )}
        <div className="pat-row2">
          {field("Montant par mois", <AmountInput className="pat-input" value={amount} onChange={(raw) => setAmount(raw)} enterKeyHint="next" data-autofocus placeholder="0,00" />)}
          {field("Jour", (
            <select className="pat-input" value={day} onChange={(e) => setDay(+e.target.value)}>
              {DAYS.map((d) => <option key={d} value={d}>{d === 0 ? "Dernier jour" : d}</option>)}
            </select>
          ))}
        </div>
        {kind === "buy" && (
          <>
            {field("Ligne", (
              <select className="pat-input" value={positionId} onChange={(e) => setPositionId(e.target.value)}>
                {lines.map((l) => <option key={l.position.id} value={l.position.id}>{l.position.ticker} — {l.position.label}</option>)}
              </select>
            ))}
            {field(
              "Frais",
              <select className="pat-input" value={preset} onChange={(e) => setPreset(e.target.value)}>
                {options.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                <option value={CUSTOM}>Saisie libre</option>
              </select>,
              estimate != null && preset !== CUSTOM ? <><Money value={estimate} currency={currency} decimals={2} /> par ordre</> : undefined,
            )}
            {preset === CUSTOM && (
              <div className="pat-row2">
                {field("Fixe par ordre", <AmountInput className="pat-input" value={fixed} onChange={(raw) => setFixed(raw)} enterKeyHint="next" placeholder="0,00" />)}
                {field("% de l'ordre", <AmountInput className="pat-input" value={pct} onChange={(raw) => setPct(raw)} placeholder="0" aria-invalid={feesInvalid || undefined} />)}
              </div>
            )}
          </>
        )}
        {extra}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
