import { useState, type FormEvent } from "react";
import { invoke } from "../invoke-adapter";
import { useIsPhone } from "../platform";
import { splitScopedId, type WriteProfile } from "../ScopeContext";
import { progressLabel, type AnnualRow, type AnnualSummary } from "../utils/objectives";
import { fmtDate, fmtPct } from "../utils/format";
import { parseAmount } from "../utils/parseAmount";
import { AmountInput, Avatar, Button, Card, CardHeader, Cell2, DataTable, Gauge, IconButton, Money, withPct, type Column } from "./ui";
import "./AnnualObjectives.css";

interface Props {
  summary: AnnualSummary;
  year: number;
  currency: string;
  onChanged: () => void;
  /** Écriture : en foyer, l'objectif s'écrit chez le titulaire du compte. */
  write: Pick<WriteProfile, "canWrite" | "reason">;
  /** Foyer : nom et rang du propriétaire de chaque compte (pastille). */
  owner?: (accountId: string) => { name: string; first: boolean } | null;
}

const pct = (n: number) => fmtPct(n, { decimals: 0 });
/** progressLabel, le pourcentage en chiffres (<Pct>). */
const progress = (p: number | null, reached: boolean) =>
  p == null ? progressLabel(p, reached, pct) : withPct(progressLabel(p, reached, pct), p, { decimals: 0 });

/** Le compte chez son titulaire : en foyer, l'id porte le profil (« camille:pea »). */
function holderOf(accountId: string): { profileId?: string; accountId: string } {
  const s = splitScopedId(accountId);
  return s ? { profileId: s.profileId, accountId: s.localId } : { accountId };
}

function TargetEditor({ row, onDone, onCancel }: { row: AnnualRow; onDone: () => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(String(row.target || ""));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const v = parseAmount(draft);
    if (!Number.isFinite(v) || v < 0) return;
    await invoke("set_account_target", { ...holderOf(row.accountId), target: v });
    onDone();
  };
  return (
    <form className="ao-edit" onSubmit={save}>
      <AmountInput
        className="ui-input ao-edit-input"
        aria-label={`Objectif ${row.label}`}
        value={draft}
        onChange={(raw) => setDraft(raw)}
        autoFocus
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <Button variant="primary" type="submit">
        OK
      </Button>
    </form>
  );
}

/**
 * Objectifs de l'année par compte (greffe « tableau dense »). Une base, une
 * progression : « +X € sur Y € prévus (Z %) », comme la carte du total.
 */
export function AnnualObjectives({ summary, year, currency, onChanged, write, owner }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const phone = useIsPhone();
  if (summary.rows.length === 0) return null;
  // Vue foyer : écrit chez le titulaire, sans quitter le foyer.
  const canEdit = write.canWrite || write.reason === "foyer";

  const clear = async (row: AnnualRow) => {
    await invoke("set_account_target", { ...holderOf(row.accountId), target: 0 });
    onChanged();
  };

  const accountCell = (r: AnnualRow) => {
    const o = owner?.(r.accountId);
    return (
      <span className="ao-account">
        {o && <Avatar name={o.name} size={22} variant={o.first ? "solid" : "soft"} />}
        <Cell2 main={r.label} sub={r.baseSince ? `suivi depuis le ${fmtDate(r.baseSince)}` : undefined} />
      </span>
    );
  };
  const targetCell = (r: AnnualRow) =>
    editing === r.accountId ? (
      <TargetEditor row={r} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); onChanged(); }} />
    ) : (
      <span className="ao-target">
        {r.target > 0 ? <Money value={r.target} currency={currency} /> : <span className="u-faint">—</span>}
        {canEdit ? (
          <>
            <IconButton icon="pencil" variant="ghost" label={`Modifier l'objectif ${r.label}`} onClick={() => setEditing(r.accountId)} />
            {r.target > 0 && (
              <IconButton icon="x" variant="ghost" label={`Supprimer l'objectif ${r.label}`} onClick={() => void clear(r)} />
            )}
          </>
        ) : null}
      </span>
    );
  const progressCell = (r: AnnualRow) =>
    r.target <= 0 ? (
      <span className="u-faint">pas d'objectif</span>
    ) : (
      <Gauge
        value={r.pct ?? (r.reached ? 100 : 0)}
        size={6}
        label={`Objectif ${year} : ${r.label}`}
        start={
          r.pct == null ? (
            // Sans mois : la base peut être l'entrée dans le suivi, pas janvier.
            "déjà atteint"
          ) : r.reached ? (
            <>
              <Money value={r.done} signed currency={currency} /> depuis {r.baseSince ? "le suivi" : "janvier"}
            </>
          ) : (
            <>
              <Money value={r.done} signed currency={currency} /> sur <Money value={r.planned} currency={currency} />
            </>
          )
        }
        end={r.pct != null ? progress(r.pct, r.reached) : undefined}
      />
    );
  const totalPct = summary.total && <span>{progress(summary.total.pct, summary.total.reached)}</span>;

  const columns: Column<AnnualRow>[] = [
    { key: "compte", header: "Compte", width: "23%", render: accountCell },
    {
      key: "base",
      header: <span className="ao-th-wrap">Au 1er janv. {year}</span>,
      width: "17%",
      numeric: true,
      hideBelow: "md",
      render: (r) => <Money value={r.base} currency={currency} />,
      total: summary.total && <Money value={summary.total.base} currency={currency} />,
    },
    {
      key: "current",
      header: "Aujourd'hui",
      width: "13%",
      numeric: true,
      render: (r) => <Money value={r.current} currency={currency} />,
      total: summary.total && <Money value={summary.total.current} currency={currency} />,
    },
    {
      key: "target",
      header: `Objectif fin ${year}`,
      numeric: true,
      width: "22%",
      render: targetCell,
      total: summary.total && <Money value={summary.total.target} currency={currency} />,
    },
    { key: "progress", header: "Progression", width: "25%", render: progressCell, total: totalPct },
  ];

  return (
    <Card className="ao-card" variant="flush">
      <CardHeader
        className="ao-head"
        title={`Objectifs ${year} par compte`}
      />
      {phone ? (
        // Au téléphone, une carte par compte : cinq colonnes ne tiennent pas en 358 px.
        <ul className="ao-list" aria-label={`Objectifs ${year} par compte`}>
          {summary.rows.map((r) => (
            <li key={r.accountId} className="ao-item">
              <div className="ao-item-top">
                {accountCell(r)}
                {targetCell(r)}
              </div>
              {progressCell(r)}
            </li>
          ))}
          {summary.total && (
            <li className="ao-item ao-item--total">
              <span className="ao-total-label">Total</span>
              <Money value={summary.total.target} currency={currency} />
              <span className="ao-total-pct">{totalPct}</span>
            </li>
          )}
        </ul>
      ) : (
        <DataTable
          columns={columns}
          rows={summary.rows}
          rowKey={(r) => r.accountId}
          caption={`Objectifs ${year} par compte`}
          showTotal={!!summary.total}
        />
      )}
    </Card>
  );
}

