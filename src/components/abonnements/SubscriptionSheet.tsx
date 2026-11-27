import { useState, type FormEvent, type ReactNode } from "react";
import type { Subscription, SubscriptionFields } from "../../types";
import { AmountInput, Button, enterToNextField, Segmented, Sheet, useToast } from "../ui";
import { operationError, settle, writtenToast } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { debitDateFor, deleteSubscription, fieldsOf, parseSentence, saveSubscription } from "../../utils/subscriptions";
import "../patrimoine/patrimoine.css";

/**
 * Ajouter un abonnement (une phrase, ou les champs) ou le modifier. Une
 * requête par geste : enregistrer, ou supprimer (rattrapable depuis le toast).
 * Le payeur est une personne ou « Commun » ; un abonnement est rangé dans le
 * profil de la personne, un commun chez la personne de l'appareil. Modifier ne
 * change pas de profil : la personne reste, seul « Commun » se coche.
 */

const SHARED = "shared";
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const RHYTHM_LABEL: Record<number, string> = { 1: "Mois", 2: "2 mois", 3: "Trimestre", 6: "Semestre", 12: "An" };

export interface Person {
  id: string;
  name: string;
}

interface Props {
  /** À modifier ; absent : un nouvel abonnement. */
  sub?: Subscription;
  /** Profil qui porte `sub` (ou, pour un nouvel abonnement, les personnes au choix). */
  owner?: string;
  people: Person[];
  /** Personne de l'appareil : payeur par défaut, et où se range un commun. */
  deviceOwner: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

const dayOf = (date: string) => +date.slice(8, 10);
/** « 12 », « 69,90 » : les centimes en entier dès qu'il y en a. */
const amountText = (x: number | undefined) =>
  x == null ? "" : Number.isInteger(x) ? String(x) : x.toFixed(2).replace(".", ",");
const monthOf = (date: string) => +date.slice(5, 7);

export function SubscriptionSheet({ sub, owner, people, deviceOwner, onClose, onSaved }: Props) {
  const today = todayLocalIso();
  const editing = !!sub;
  const [sentence, setSentence] = useState("");
  const [label, setLabel] = useState(sub?.label ?? "");
  const [amount, setAmount] = useState(amountText(sub?.amount));
  const [every, setEvery] = useState(sub?.every_months ?? 1);
  const [day, setDay] = useState(sub ? dayOf(sub.debit_date) : dayOf(today));
  const [month, setMonth] = useState(sub ? monthOf(sub.debit_date) : monthOf(today));
  const [payer, setPayer] = useState(sub ? (sub.shared ? SHARED : owner ?? deviceOwner) : deviceOwner);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modifier : la personne du profil, ou le commun ; ajouter : chacun, ou le commun.
  const choices = editing ? people.filter((p) => p.id === owner) : people;
  const rhythms = [...new Set([1, 3, 12, every])].sort((a, b) => a - b);

  const fromSentence = (text: string) => {
    setSentence(text);
    const p = parseSentence(text);
    if (p.label !== undefined) setLabel(p.label);
    if (p.amount !== undefined) setAmount(amountText(p.amount));
    if (p.every_months !== undefined) setEvery(p.every_months);
    if (p.day !== undefined) setDay(p.day);
    if (p.month !== undefined) setMonth(p.month);
    if (p.shared) setPayer(SHARED);
  };

  const x = parseAmount(amount);
  const invalid = busy || !label.trim() || !(x > 0);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    // Même jour, même mois et même rythme : la date enregistrée reste.
    const same = sub && sub.every_months === every && dayOf(sub.debit_date) === day && (every === 1 || monthOf(sub.debit_date) === month);
    const fields: SubscriptionFields = {
      label: label.trim(),
      amount: x,
      every_months: every,
      debit_date: same ? sub.debit_date : debitDateFor(day, every === 1 ? null : month, every, today),
      shared: payer === SHARED,
    };
    // Un commun se range chez la personne de l'appareil (ou la première), une personne chez elle.
    const profileId = sub ? owner : payer === SHARED ? (people.some((p) => p.id === deviceOwner) ? deviceOwner : people[0]?.id) : payer;
    try {
      const saved = await saveSubscription(fields, { profileId, id: sub?.id });
      toast.show(
        sub
          ? writtenToast("Abonnement modifié", () => saveSubscription(fieldsOf(sub), { profileId, id: sub.id }), onSaved)
          : writtenToast("Abonnement ajouté", () => deleteSubscription(saved.id, { profileId }), onSaved),
      );
      await settle(onSaved);
      onClose();
    } catch (err) {
      setError(operationError(err, "L'abonnement n'a pas été enregistré. Réessaie."));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!sub || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteSubscription(sub.id, { profileId: owner });
      toast.show(writtenToast("Abonnement supprimé", () => saveSubscription(fieldsOf(sub), { profileId: owner }), onSaved));
      await settle(onSaved);
      onClose();
    } catch (err) {
      setError(operationError(err, "Rien n'a été supprimé. Réessaie."));
      setBusy(false);
    }
  };

  const field = (text: string, input: ReactNode) => (
    <label className="pat-field">
      <span>{text}</span>
      {input}
    </label>
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={editing ? "Modifier l'abonnement" : "Nouvel abonnement"}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          {editing ? (
            <Button variant="ghost" icon="x" disabled={busy} onClick={() => void remove()}>Supprimer</Button>
          ) : (
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
          )}
          <Button variant="primary" type="submit" form="abo-form" disabled={invalid}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="abo-form" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        {!editing &&
          field("En une phrase", (
            <input
              className="ui-input"
              value={sentence}
              onChange={(e) => fromSentence(e.target.value)}
              placeholder="Netflix 13,49 le 17"
              enterKeyHint="next"
              autoComplete="off"
              data-autofocus
            />
          ))}
        <div className="pat-row2">
          {field("Nom", <input className="ui-input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} enterKeyHint="next" />)}
          {field("Montant", <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} enterKeyHint="next" placeholder="0,00" />)}
        </div>
        <Segmented<string>
          label="Rythme"
          variant="ui"
          block
          value={String(every)}
          onChange={(v) => setEvery(+v)}
          options={rhythms.map((r) => ({ value: String(r), label: RHYTHM_LABEL[r] ?? `${r} mois` }))}
        />
        <div className="pat-row2">
          {field("Jour", (
            <select className="ui-input" value={day} onChange={(e) => setDay(+e.target.value)}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          ))}
          {every !== 1 &&
            field("Mois", (
              <select className="ui-input" value={month} onChange={(e) => setMonth(+e.target.value)}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            ))}
        </div>
        {choices.length > 0 && (
          <Segmented<string>
            label="Payé par"
            variant="ui"
            block
            value={payer}
            onChange={setPayer}
            options={[...choices.map((p) => ({ value: p.id, label: p.name })), { value: SHARED, label: "Commun" }]}
          />
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
