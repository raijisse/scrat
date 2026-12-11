import { useMemo, useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import type { DashboardData, Project, ProjectFields, ProjectKind, ProjectPart, ProjectPartFields, PropertyRef } from "../../types";
import { lastReadingDate } from "../../utils/accountRows";
import { todayLocalIso } from "../../utils/dates";
import { useMoney } from "../../utils/money";
import { operationError, round2 } from "../../utils/operations";
import { parseAmount } from "../../utils/parseAmount";
import type { ProjectPlan } from "../../utils/projectPlan";
import { inReserve, kindOf, pinsOf, projectKey, projectsView, ymLabel, type PersonData, type PersonSplit, type ProjectLine } from "../../utils/projects";
import { normalizeLabel } from "../../utils/mergeProfiles";
import { resaleCurve } from "../../utils/propertyEquity";
import { AmountInput, Button, Check, Segmented, Sheet } from "../ui";
import { FundingFields, loanInvalid, notaryInvalid, type Funding, type SaleOption } from "./FundingFields";
import { ProjectHead } from "./ProjectHead";
import { equityOf, saleCopies } from "./useProjectPlans";
import "../patrimoine/patrimoine.css";
import "./Hypotheses.css";
import "./ProjectsCard.css";

interface Props {
  /** À modifier ; null : un nouveau projet. */
  line: ProjectLine | null;
  /** La personne de la vue : ses comptes portent les parts. */
  person: PersonData;
  /** Toutes les personnes du calcul (aperçu d'un projet commun). */
  people: PersonData[];
  split: PersonSplit;
  hasPartner: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  currency?: string;
  /** Données brutes par profil chargé : les biens à revendre. */
  data?: Record<string, DashboardData>;
  /** Plan de chaque projet, par clé : le pied montre celui du projet enregistré. */
  plans?: Record<string, ProjectPlan>;
}

interface Row {
  accountId: string;
  base: string;
  monthly: string;
}

const DRAFT_ID = "__draft__";
const text = (x: number) => (x === 0 ? "" : Number.isInteger(x) ? String(x) : x.toFixed(2).replace(".", ","));
const num = (raw: string) => (raw.trim() === "" ? 0 : parseAmount(raw));
const KINDS: { value: ProjectKind; label: string }[] = [
  { value: "property", label: "Immobilier" },
  { value: "net_worth", label: "Patrimoine" },
  { value: "other", label: "Autre" },
];
const NOTARY_DEFAULT = 0.075;
const monthsBetween = (from: string, to: string) => (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7));

/**
 * Nouveau projet, ou modifier un projet : nom, montant, date facultative, et
 * l'argent mis de côté sur chacun de ses comptes (déjà de côté, par mois).
 * Un projet commun s'écrit chez la personne qui l'a créé ; les parts, chez
 * la personne de la vue (ses propres comptes seulement).
 */
export function ProjectSheet({ line, person, people, split, hasPartner, onClose, onSaved, currency, data, plans }: Props) {
  const money = useMoney();
  const today = todayLocalIso();
  const cur = today.slice(0, 7);
  const selfId = person.profileId;
  const owner = line?.profileId ?? selfId;
  const key = line?.key ?? projectKey(selfId, DRAFT_ID);
  const own = owner === selfId;

  const [label, setLabel] = useState(line?.project.label ?? "");
  const [kind, setKind] = useState<ProjectKind>(line ? kindOf(line.project) : "other");
  const [amount, setAmount] = useState(line?.project.amount != null ? text(line.project.amount) : "");
  const [funding, setFunding] = useState<Funding>({
    notaryRate: line?.project.notary_rate ?? NOTARY_DEFAULT,
    loan: line?.project.loan ?? null,
    sale: line?.project.sale ?? null,
  });
  const pinnedNow = pinsOf(people)[selfId] === key;
  const [pinOn, setPinOn] = useState(pinnedNow);
  const [month, setMonth] = useState(line?.project.month ?? "");
  const [shared, setShared] = useState(line?.project.shared ?? false);
  const [rows, setRows] = useState<Row[]>(() => {
    // Une part sur un compte supprimé depuis n'est plus proposée.
    const mine = person.parts.filter(
      (p) => projectKey(p.project_profile_id, p.project_id) === key && person.accounts.some((a) => a.id === p.account_id),
    );
    if (mine.length > 0) {
      return mine.map((p) => ({ accountId: p.account_id, base: text(split.accounts[p.account_id]?.parts[key] ?? 0), monthly: text(p.monthly) }));
    }
    const first = person.accounts.find(inReserve) ?? person.accounts[0];
    return first ? [{ accountId: first.id, base: "", monthly: "" }] : [];
  });
  const [confirming, setConfirming] = useState(false);
  /** Projet créé par un essai précédent dont les parts ont échoué : on le modifie au lieu d'en créer un autre. */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const maxOf = (accountId: string) => {
    const s = split.accounts[accountId];
    return round2((s?.parts[key] ?? 0) + (s?.available ?? 0));
  };
  // La mise de côté mensuelle part de ce mois-ci, même sur un compte saisi il y a longtemps.
  const baseMonthOf = (accountId: string) => {
    const last = lastReadingDate(accountId, person.entries)?.slice(0, 7);
    return last && last > cur ? last : cur;
  };
  const x = amount.trim() === "" ? NaN : parseAmount(amount);
  const hasAmount = x > 0;
  const isProperty = kind === "property";
  const rowErrors = rows.map((r) => {
    const base = num(r.base);
    const monthly = num(r.monthly);
    if (!(base >= 0) || !(monthly >= 0)) return "invalid";
    return base > maxOf(r.accountId) + 0.005 ? "max" : null;
  });
  const used = new Set(rows.map((r) => r.accountId));
  const fundingInvalid = isProperty && (notaryInvalid(funding.notaryRate) || loanInvalid(funding.loan));
  const missing = isProperty ? !hasAmount && !month : !hasAmount;
  const parts: ProjectPartFields[] = (kind === "net_worth" ? [] : rows)
    .map((r) => ({ account_id: r.accountId, base_amount: num(r.base), base_month: baseMonthOf(r.accountId), monthly: num(r.monthly) }))
    .filter((p) => p.base_amount > 0 || p.monthly > 0);
  /** Pas de « Mis de côté » : un Patrimoine n'en a pas, un projet en tête sans parts (enregistrées ou saisies) non plus. */
  const showParts = kind !== "net_worth" && !(pinOn && parts.length === 0);
  const invalid =
    busy || !label.trim() || missing || fundingInvalid || (showParts && (rowErrors.some((e) => e !== null) || used.size !== rows.length));

  const saleMonth = month || cur;
  const storedSale = line?.project.sale ?? null;
  const saleOptions = useMemo((): SaleOption[] => {
    if (!isProperty || !data) return [];
    const k = Math.max(0, monthsBetween(cur, saleMonth));
    // Projet commun (le sien mis « À deux », ou celui de l'autre) : un bien en
    // indivision a une copie chez chacun ; une seule option par libellé, et la
    // revente de toutes les copies, comme le plan (saleCopies).
    const common = shared || !own;
    const ids = common ? [selfId, ...Object.keys(data).filter((pid) => pid !== selfId)] : [selfId];
    const byLabel = new Map<string, PropertyRef>();
    for (const pid of ids) {
      for (const p of data[pid]?.properties ?? []) {
        if (!(p.share > 0)) continue;
        const ref: PropertyRef = { profile_id: pid, property_id: p.id };
        const name = common ? normalizeLabel(p.label) : `${pid}:${p.id}`;
        // La copie de la personne d'abord, sauf la revente déjà enregistrée.
        const stored = storedSale?.profile_id === pid && storedSale.property_id === p.id;
        if (!byLabel.has(name) || stored) byLabel.set(name, ref);
      }
    }
    return [...byLabel.values()].map((ref) => ({
      ref,
      label: data[ref.profile_id].properties!.find((p) => p.id === ref.property_id)!.label,
      resale: saleCopies(ref, common, data).reduce((t, c) => t + (resaleCurve(equityOf(c.data), c.propertyId, k, today)[k] ?? 0), 0),
    }));
  }, [isProperty, data, shared, own, selfId, saleMonth, cur, today, storedSale]);

  const preview = useMemo(() => {
    if (!hasAmount) return null;
    const draft: Project = {
      ...(line?.project ?? { id: DRAFT_ID, keeps_value: true, status: "active" as const, done_at: null, modified_at: "" }),
      label, amount: x, month: month || null, shared, kind, notary_rate: isProperty ? funding.notaryRate : null,
      loan: isProperty ? funding.loan : null, sale: isProperty ? funding.sale : null,
    };
    const ownerRef = owner === selfId ? null : owner;
    const pinned = pinOn ? { project_profile_id: ownerRef, project_id: draft.id } : pinnedNow ? null : undefined;
    const draftParts: ProjectPart[] = parts.map((p) => ({
      ...p, project_profile_id: owner, project_id: draft.id, modified_at: "",
    }));
    const edited = people.map((p) => {
      let next = p;
      if (p.profileId === owner) {
        const projects = line ? p.projects.map((q) => (q.id === draft.id ? draft : q)) : [...p.projects, draft];
        next = { ...next, projects };
      }
      if (p.profileId === selfId) {
        const others = next.parts.filter((q) => projectKey(q.project_profile_id, q.project_id) !== key);
        next = { ...next, parts: [...others, ...draftParts], ...(pinned !== undefined ? { pin: pinned } : {}) };
      }
      return next;
    });
    return projectsView(edited, today, new Set(Object.values(pinsOf(edited)))).projects.find((l) => l.key === key) ?? null;
  }, [hasAmount, x, label, month, shared, parts, people, owner, selfId, key, line, today, kind, isProperty, funding, pinOn, pinnedNow]);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    const fields: ProjectFields = {
      label: label.trim(),
      amount: hasAmount ? x : null,
      kind,
      notary_rate: isProperty ? funding.notaryRate : null,
      loan: isProperty ? funding.loan : null,
      sale: isProperty ? funding.sale : null,
      month: month || null,
      shared,
      keeps_value: line?.project.keeps_value ?? true,
    };
    try {
      const existing = line?.project.id ?? createdId;
      const saved: Project = existing
        ? await invoke("update_project", { profileId: owner, projectId: existing, project: fields })
        : await invoke("add_project", { profileId: selfId, project: fields });
      setCreatedId(saved.id);
      // Un Patrimoine n'a pas de parts : le serveur refuse l'appel et retire déjà les anciennes au changement de type.
      if (kind !== "net_worth") {
        await invoke("set_project_parts", { profileId: selfId, projectProfileId: owner, projectId: saved.id, parts });
      }
      try {
        if (pinOn !== pinnedNow) {
          await invoke("set_pinned_project", {
            profileId: selfId,
            pin: pinOn ? { project_profile_id: own ? null : owner, project_id: saved.id } : null,
          });
        }
      } catch (err) {
        // Projet et parts écrits : la liste doit se rafraîchir, seule l'épingle manque.
        await onSaved();
        setError(operationError(err, "Projet enregistré, pas mis en tête. Réessaie."));
        setBusy(false);
        return;
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(operationError(err, "Le projet n'a pas été enregistré. Réessaie."));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!line || busy) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("delete_project", { profileId: owner, projectId: line.project.id });
      await onSaved();
      onClose();
    } catch (err) {
      setError(operationError(err, "Rien n'a été supprimé. Réessaie."));
      setBusy(false);
    }
  };

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const plan = line ? plans?.[line.key] : undefined;
  const free = person.accounts.filter((a) => !used.has(a.id));

  return (
    <Sheet
      open
      onClose={onClose}
      title={line ? line.project.label : "Nouveau projet"}
      dismissible={!busy}
      footer={
        <>
        {plan && <ProjectHead plan={plan} currency={currency} compact />}
        <div className="pat-sheet-foot">
          {line ? (
            confirming ? (
              <Button variant="ghost" icon="x" disabled={busy} onClick={() => void remove()}>Confirmer la suppression</Button>
            ) : (
              <Button variant="ghost" icon="x" disabled={busy} onClick={() => setConfirming(true)}>Supprimer</Button>
            )
          ) : (
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
          )}
          <Button variant="primary" type="submit" form="project-form" disabled={invalid}>{busy ? "…" : "Enregistrer"}</Button>
        </div>
        </>
      }
    >
      <form id="project-form" className="pat-form" onSubmit={submit} noValidate>
        <label className="pat-field">
          <span>Nom</span>
          <input className="ui-input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} data-autofocus />
        </label>
        <Segmented label="Type" variant="ui" block value={kind} options={KINDS} onChange={setKind} />
        <label className="pat-field">
          <span>{isProperty ? "Prix" : "Montant"}</span>
          <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} placeholder={isProperty ? undefined : "0"} />
        </label>
        <label className="pat-field">
          <span>Date</span>
          <input className="ui-input" type="month" value={month} min={cur} onChange={(e) => setMonth(e.target.value)} />
        </label>
        {isProperty && (
          <FundingFields
            value={funding}
            onChange={setFunding}
            properties={saleOptions}
            monthLabel={ymLabel(saleMonth)}
            currency={currency}
          />
        )}
        {hasPartner && own && (
          <Check checked={shared} onChange={setShared}>À deux</Check>
        )}
        {showParts && rows.map((r, i) => (
          <div key={i} className="project-part">
            <label className="pat-field">
              <span>Compte</span>
              <select className="ui-input" value={r.accountId} onChange={(e) => setRow(i, { accountId: e.target.value })}>
                {person.accounts
                  .filter((a) => a.id === r.accountId || !used.has(a.id))
                  .map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </label>
            <div className="pat-row2">
              <label className="pat-field">
                <span>Déjà de côté</span>
                <AmountInput className="ui-input" value={r.base} onChange={(raw) => setRow(i, { base: raw })} placeholder="0" />
              </label>
              <label className="pat-field">
                <span>Par mois</span>
                <AmountInput className="ui-input" value={r.monthly} onChange={(raw) => setRow(i, { monthly: raw })} placeholder="0" />
              </label>
            </div>
            {rowErrors[i] === "max" && (
              <p className="pat-field-error" role="alert">{money(maxOf(r.accountId), currency)} au plus sur ce compte</p>
            )}
          </div>
        ))}
        {showParts && free.length > 0 && (
          <div>
            <Button variant="ghost" icon="plus" onClick={() => setRows((rs) => [...rs, { accountId: free[0].id, base: "", monthly: "" }])}>
              Ajouter un compte
            </Button>
          </div>
        )}
        <label className="hyp-switch">
          <input type="checkbox" role="switch" checked={pinOn} onChange={(e) => setPinOn(e.target.checked)} />
          <span className="hyp-switch-track" aria-hidden="true" />
          En tête
        </label>
        {preview && (preview.late && preview.needed != null && preview.project.month ? (
          <p className="projects-row-late">{money(preview.needed, currency)}/mois pour {ymLabel(preview.project.month)}</p>
        ) : preview.arrival ? (
          <p className="projects-row-pace">{ymLabel(preview.arrival)}</p>
        ) : null)}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
