import { Fragment, useState, type FormEvent } from "react";
import { invoke } from "../invoke-adapter";
import { splitScopedId, type WriteProfile } from "../ScopeContext";
import { progressLabel, type AnnualRow, type AnnualSummary, type PaceTone } from "../utils/objectives";
import { fmtDate, fmtPct } from "../utils/format";
import { useMoney } from "../utils/money";
import { parseAmount } from "../utils/parseAmount";
import { AmountInput, Avatar, Button, Card, CardHeader, EmptyState, Gauge, IconButton, InfoTip, Legend, Money, withPct } from "./ui";
import "./AnnualTargetCard.css";

interface Props {
  summary: AnnualSummary;
  /** Solde attendu au 31 décembre au rythme actuel, et la couleur qui en découle (annualPace). */
  pace: { expected: number; tone: PaceTone } | null;
  currency: string;
  year: number;
  onChanged: () => void;
  /** Écriture : en foyer, l'objectif s'écrit chez le titulaire du compte. */
  write: Pick<WriteProfile, "canWrite" | "reason">;
  /** Foyer : nom et rang du propriétaire de chaque compte (un intertitre par personne). */
  owner?: (accountId: string) => { name: string; first: boolean } | null;
}

const pctOf = (n: number) => fmtPct(n, { decimals: 0 });
/** « 60 % », « 108 % · atteint », « atteint dès janvier ». */
const progress = (p: number | null, reached: boolean) =>
  p == null ? progressLabel(p, reached, pctOf) : withPct(progressLabel(p, reached, pctOf), p, { decimals: 0 });

/** Le compte chez son titulaire : en foyer, l'id porte le profil (« camille:pea »). */
function holderOf(accountId: string): { profileId?: string; accountId: string } {
  const s = splitScopedId(accountId);
  return s ? { profileId: s.profileId, accountId: s.localId } : { accountId };
}

/**
 * Parts de la barre de l'année, en % du prévu : l'épargne en violet, le
 * marché en vert. Une perte de marché mange le bout de l'épargne (rouge) ;
 * des retraits nets ne laissent que le gain qui reste.
 */
function splitSegments(saved: number, done: number, planned: number) {
  const market = done - saved;
  const pct = (x: number) => (x / planned) * 100;
  if (saved >= 0 && market >= 0) return [{ value: pct(saved), kind: "savings" as const }, { value: pct(market), kind: "gain" as const }];
  if (saved >= 0) return [{ value: pct(Math.max(0, done)), kind: "savings" as const }, { value: pct(Math.min(saved, -market)), kind: "loss" as const }];
  return [{ value: pct(Math.max(0, done)), kind: "gain" as const }];
}

/** Les comptes groupés par titulaire (foyer), dans l'ordre d'arrivée. */
function byOwner(rows: AnnualRow[], owner: Props["owner"]) {
  const groups: { key: string; who: { name: string; first: boolean } | null; rows: AnnualRow[] }[] = [];
  for (const r of rows) {
    const who = owner?.(r.accountId) ?? null;
    const key = who?.name ?? "";
    const g = groups.find((x) => x.key === key);
    if (g) g.rows.push(r);
    else groups.push({ key, who, rows: [r] });
  }
  return groups;
}

function AccountLine({ r, year, currency }: { r: AnnualRow; year: number; currency: string }) {
  return (
    <li className="annual-row">
      <div className="annual-row-top">
        <span className="annual-row-label">
          {r.label}
          {r.baseSince && <small>suivi depuis le {fmtDate(r.baseSince)}</small>}
        </span>
        <span className="annual-row-fig">
          <Money value={r.done} signed={Math.abs(r.done) >= 0.5} currency={currency} bare={r.planned > 0} />
          {r.planned > 0 && (
            <span className="annual-row-of">
              {" "}/ <Money value={r.planned} currency={currency} />
            </span>
          )}
        </span>
      </div>
      <Gauge
        value={r.pct ?? (r.reached ? 100 : 0)}
        size={6}
        label={`Objectif ${year} : ${r.label}`}
        start={<>visé <Money value={r.target} currency={currency} /></>}
        end={progress(r.pct, r.reached)}
      />
    </li>
  );
}

/** Mode « Modifier » : toutes les cibles en saisie, OK n'écrit que ce qui change. */
function TargetsEditor({ rows, owner, onDone, onCancel }: { rows: AnnualRow[]; owner: Props["owner"]; onDone: () => void; onCancel: () => void }) {
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.accountId, r.target > 0 ? String(r.target) : ""])),
  );
  const [busy, setBusy] = useState(false);
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try {
      for (const r of rows) {
        const raw = drafts[r.accountId].trim();
        const v = raw === "" ? 0 : parseAmount(raw);
        if (!Number.isFinite(v) || v < 0 || Math.abs(v - r.target) < 0.005) continue;
        await invoke("set_account_target", { ...holderOf(r.accountId), target: v });
      }
    } finally {
      setBusy(false);
      onDone();
    }
  };
  return (
    <form className="annual-edit" onSubmit={save} onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <div className="annual-section-head">
        <span className="label-micro">Par compte</span>
        <Button variant="ghost" type="submit" disabled={busy}>
          OK
        </Button>
      </div>
      {byOwner(rows, owner).map((g) => (
        <Fragment key={g.key}>
          {g.who && <OwnerHead who={g.who} />}
          <ul className="annual-rows">
            {g.rows.map((r) => (
              <li key={r.accountId} className="annual-row annual-row--edit">
                <label className="annual-row-label" htmlFor={`target-${r.accountId}`}>
                  {r.label}
                </label>
                <span className="annual-edit-field">
                  <AmountInput
                    id={`target-${r.accountId}`}
                    className="ui-input annual-edit-input"
                    aria-label={`Objectif ${r.label}`}
                    value={drafts[r.accountId]}
                    placeholder="—"
                    onChange={(raw) => setDrafts((d) => ({ ...d, [r.accountId]: raw }))}
                  />
                  <span className="annual-edit-unit">€</span>
                  {drafts[r.accountId] !== "" && (
                    <IconButton
                      icon="x"
                      variant="ghost"
                      label={`Effacer l'objectif ${r.label}`}
                      onClick={() => setDrafts((d) => ({ ...d, [r.accountId]: "" }))}
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Fragment>
      ))}
    </form>
  );
}

function OwnerHead({ who }: { who: { name: string; first: boolean } }) {
  return (
    <h3 className="annual-owner">
      <Avatar name={who.name} size={22} variant={who.first ? "solid" : "soft"} />
      {who.name}
    </h3>
  );
}

/**
 * L'année, en un bloc (Régis, 30/11) : « +X / Y », coloré selon que le rythme
 * actuel suffit, le reste juste dessous, d'où vient la progression, puis les
 * comptes. Un seul solde : tous les comptes visés comptent, y compris ceux qui
 * étaient déjà au-dessus de leur cible. Un seul « Modifier » pour les cibles.
 */
export function AnnualTargetCard({ summary, pace, currency, year, onChanged, write, owner }: Props) {
  const [editing, setEditing] = useState(false);
  const money = useMoney();
  const total = summary.total;
  const canEdit = write.canWrite || write.reason === "foyer";
  const visible = summary.rows.filter((r) => r.target > 0);

  const accountsPart = editing ? (
    <TargetsEditor
      rows={summary.rows}
      owner={owner}
      onCancel={() => setEditing(false)}
      onDone={() => {
        setEditing(false);
        onChanged();
      }}
    />
  ) : (
    (visible.length > 0 || canEdit) && (
      <div className="annual-accounts">
        <div className="annual-section-head">
          <span className="label-micro">Par compte</span>
          {canEdit && (
            <Button variant="ghost" onClick={() => setEditing(true)}>
              Modifier
            </Button>
          )}
        </div>
        {visible.length > 0 &&
          byOwner(visible, owner).map((g) => (
            <Fragment key={g.key}>
              {g.who && <OwnerHead who={g.who} />}
              <ul className="annual-rows" aria-label={g.who ? `Objectifs ${year} de ${g.who.name}` : `Objectifs ${year} par compte`}>
                {g.rows.map((r) => (
                  <AccountLine key={r.accountId} r={r} year={year} currency={currency} />
                ))}
              </ul>
            </Fragment>
          ))}
      </div>
    )
  );

  if (!total) {
    return (
      <Card className="annual-card">
        <CardHeader title={`Objectif ${year}`} />
        {!editing && <EmptyState compact icon="target" title="Pas d'objectif cette année" />}
        {accountsPart}
      </Card>
    );
  }

  const tone = pace?.tone ?? (total.reached ? "ok" : "far");
  const hasPlan = total.planned > 0;
  return (
    <Card className="annual-card">
      <CardHeader title={`Objectif ${year}`} sub={<>Solde visé fin {year} : <Money value={total.target} currency={currency} /></>} />
      <div className="annual-body">
        <div className="annual-main">
          <div className="annual-hero">
            <p className="annual-figures">
              <Money value={total.done} signed currency={currency} size="lg" bare={hasPlan} className={`annual-done annual-pace--${tone}`} />
              {hasPlan && (
                <span className="annual-of">
                  / <Money value={total.planned} currency={currency} />
                </span>
              )}
            </p>
            <p className="annual-rest">
              {total.reached ? (
                "Objectif atteint"
              ) : (
                <>
                  Reste <Money value={total.remaining} currency={currency} />
                </>
              )}
              {pace && !total.reached && (
                <InfoTip label="Rythme actuel" text={`Au rythme actuel : ${money(pace.expected, currency)} au 31 déc. ${year}.`} />
              )}
            </p>
          </div>
          {hasPlan && (
            <Gauge
              value={total.pct ?? 0}
              size={10}
              label={`Objectif ${year}`}
              segments={splitSegments(total.saved, total.done, total.planned)}
              start={progress(total.pct, total.reached)}
            />
          )}
          <div className="annual-split">
            <span className="label-micro">D'où vient la progression</span>
            <Legend
              currency={currency}
              items={[
                { kind: "savings", label: "Épargne versée", amount: total.saved, signed: true },
                {
                  kind: total.done - total.saved < 0 ? "loss" : "gain",
                  label: "Effet marché",
                  amount: total.done - total.saved,
                  signed: true,
                  tone: total.done - total.saved < 0 ? "neg" : "pos",
                },
              ]}
            />
          </div>
        </div>
        {accountsPart}
      </div>
    </Card>
  );
}
