import { useState, type FormEvent, type ReactNode } from "react";
import type { Project, ProjectFields } from "../../types";
import { AmountInput, Button, enterToNextField, Segmented, Sheet, useToast } from "../ui";
import { operationError, settle, writtenToast } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import { deleteProject, parseProjectSentence, projectFieldsOf, saveProject } from "../../utils/projectInput";
import "../patrimoine/patrimoine.css";
import "./Hypotheses.css";

/**
 * Ajouter un projet (une phrase, ou les champs) ou le modifier. Une requête
 * par geste : enregistrer, ou supprimer (rattrapable depuis le toast). Le
 * payeur est une personne ou « Commun » ; un projet commun se range chez la
 * personne de l'appareil. Modifier ne change pas de profil.
 */

const SHARED = "shared";
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

export interface Person {
  id: string;
  name: string;
}

interface Props {
  /** À modifier ; absent : un nouveau projet. */
  project?: Project;
  /** Profil qui porte `project`. */
  owner?: string;
  people: Person[];
  /** Personne de l'appareil : payeur par défaut, et où se range un projet commun. */
  deviceOwner: string;
  /** « AAAA-MM-JJ ». */
  today: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

const amountText = (x: number | undefined) =>
  x == null ? "" : Number.isInteger(x) ? String(x) : x.toFixed(2).replace(".", ",");

export function ProjectSheet({ project, owner, people, deviceOwner, today, onClose, onSaved }: Props) {
  const editing = !!project;
  const thisYear = +today.slice(0, 4);
  // Par défaut : dans un an.
  const [sentence, setSentence] = useState("");
  const [label, setLabel] = useState(project?.label ?? "");
  const [amount, setAmount] = useState(amountText(project?.amount));
  const [month, setMonth] = useState(project ? +project.month.slice(5, 7) : +today.slice(5, 7));
  const [year, setYear] = useState(project ? +project.month.slice(0, 4) : thisYear + 1);
  const [payer, setPayer] = useState(project ? (project.shared ? SHARED : owner ?? deviceOwner) : deviceOwner);
  const [keeps, setKeeps] = useState(project?.keeps_value ?? false);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choices = editing ? people.filter((p) => p.id === owner) : people;
  const years = Array.from(new Set([...Array.from({ length: 16 }, (_, i) => thisYear + i), year])).sort((a, b) => a - b);

  const fromSentence = (text: string) => {
    setSentence(text);
    const p = parseProjectSentence(text);
    if (p.label !== undefined) setLabel(p.label);
    if (p.amount !== undefined) setAmount(amountText(p.amount));
    if (p.month !== undefined) setMonth(p.month);
    if (p.year !== undefined) setYear(p.year);
    if (p.shared) setPayer(SHARED);
  };

  const x = parseAmount(amount);
  const invalid = busy || !label.trim() || !(x > 0);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    const fields: ProjectFields = {
      label: label.trim(),
      amount: x,
      month: `${year}-${String(month).padStart(2, "0")}`,
      shared: payer === SHARED,
      keeps_value: keeps,
    };
    // Un projet commun se range chez la personne de l'appareil (ou la première), une personne chez elle.
    const profileId = project ? owner : payer === SHARED ? (people.some((p) => p.id === deviceOwner) ? deviceOwner : people[0]?.id) : payer;
    try {
      const saved = await saveProject(fields, { profileId, id: project?.id });
      toast.show(
        project
          ? writtenToast("Projet modifié", () => saveProject(projectFieldsOf(project), { profileId, id: project.id }), onSaved)
          : writtenToast("Projet ajouté", () => deleteProject(saved.id, { profileId }), onSaved),
      );
      await settle(onSaved);
      onClose();
    } catch (err) {
      setError(operationError(err, "Le projet n'a pas été enregistré. Réessaie."));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!project || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteProject(project.id, { profileId: owner });
      toast.show(writtenToast("Projet supprimé", () => saveProject(projectFieldsOf(project), { profileId: owner }), onSaved));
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
      title={editing ? "Modifier le projet" : "Nouveau projet"}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          {editing ? (
            <Button variant="ghost" icon="x" disabled={busy} onClick={() => void remove()}>Supprimer</Button>
          ) : (
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
          )}
          <Button variant="primary" type="submit" form="prj-form" disabled={invalid}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
      }
    >
      <form id="prj-form" className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        {!editing &&
          field("En une phrase", (
            <input
              className="ui-input"
              value={sentence}
              onChange={(e) => fromSentence(e.target.value)}
              placeholder="Voiture 15 000 sept 2027"
              enterKeyHint="next"
              autoComplete="off"
              data-autofocus
            />
          ))}
        <div className="pat-row2">
          {field("Nom", <input className="ui-input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} enterKeyHint="next" />)}
          {field("Montant", <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} enterKeyHint="next" placeholder="0" />)}
        </div>
        <div className="pat-row2">
          {field("Mois", (
            <select className="ui-input" value={month} onChange={(e) => setMonth(+e.target.value)}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          ))}
          {field("Année", (
            <select className="ui-input" value={year} onChange={(e) => setYear(+e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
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
        <label className="hyp-switch prj-keeps">
          <input type="checkbox" role="switch" checked={keeps} onChange={(e) => setKeeps(e.target.checked)} />
          <span className="hyp-switch-track" aria-hidden="true" />
          Reste dans le patrimoine
        </label>
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
