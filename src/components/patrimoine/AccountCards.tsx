import { useId, useState, type ReactNode } from "react";
import type { Account, AccountProjection, PortfolioLine } from "../../types";
import {
  BenchmarkLine, Button, Callout, Card, CardHeader, Cell2, DataTable, EmptyState, Gauge, Glyph, IconButton, KeyValueList,
  Money, Segmented, WithInfo, type Column, type GlyphName,
} from "../ui";
import { AccountChart } from "./AccountChart";
import { CeilingGauge, PerfCell } from "./AccountCells";
import type { FiscalPlan } from "./fiscal";
import type { CeilingView, PerfView } from "../../utils/accountRows";
import { OPERATION_LABEL, sharesLabel, type Operation, type OperationKind } from "../../utils/accountHistory";
import type { ApportsPoint } from "../../utils/growth";
import { Pct, RichText } from "../ui";
import { fmtDate, fmtNumber, fmtPct, fmtPrice } from "../../utils/format";
import { useIsPhone } from "../../platform";
import "./geo.css";

/** Les cartes de la fiche compte (maquette 5-fiche-pea). */

export type EvoPeriod = "1M" | "3M" | "1A" | "Tout";

export function EvolutionCard({
  perf, period, onPeriod, series, currency, apportsLabel,
}: {
  perf: PerfView;
  period: EvoPeriod;
  onPeriod: (p: EvoPeriod) => void;
  series: ApportsPoint[];
  currency: string;
  apportsLabel: string;
}) {
  const phone = useIsPhone();
  const livret = perf.kind === "rate" || (perf.kind === "none" && perf.reason === "regulated");
  const gainLabel = livret ? "Intérêts" : "Plus-value";
  return (
    <Card>
      <div className="acct-evo-head">
        <div>
          <h2 className="ui-card-title">Évolution</h2>
          {perf.kind === "none" && perf.reason === "regulated" ? (
            <p className="acct-note">Taux réglementé.</p>
          ) : (
            <>
              <PerfCell perf={perf} currency={currency} layout="hero" />
              {perf.kind === "stat" && <BenchmarkLine stat={perf.stat} />}
            </>
          )}
        </div>
        <Segmented<EvoPeriod>
          label="Période"
          value={period}
          onChange={onPeriod}
          options={[{ value: "1M", label: "1M" }, { value: "3M", label: "3M" }, { value: "1A", label: "1A" }, { value: "Tout", label: "Tout" }]}
        />
      </div>
      {series.length >= 2 ? (
        <>
          <AccountChart series={series} currency={currency} height={phone ? 180 : 240} apportsLabel={apportsLabel} gainLabel={gainLabel} />
          <ul className="acct-legend">
            <li><i className="sw-line" />Valeur</li>
            <li><i className="sw-apports" />{apportsLabel}</li>
            <li><i className="sw-band" />{gainLabel}</li>
          </ul>
        </>
      ) : (
        <EmptyState compact icon="trend" title="La courbe apparaît au deuxième relevé." />
      )}
    </Card>
  );
}

type PosRow = { kind: "line"; line: PortfolioLine } | { kind: "cash"; value: number };

export function PositionsCard({
  lines, cash, total, currency, actions, onOpen, onCash, empty, cashName = "Liquidités",
}: {
  /** « Liquidités », ou « Fonds euros » sur une assurance-vie ou un PER (cashLabel). */
  cashName?: string;
  lines: PortfolioLine[];
  cash: number;
  total: number;
  currency: string;
  actions: ReactNode;
  onOpen: (line: PortfolioLine) => void;
  onCash: () => void;
  empty: ReactNode;
}) {
  const valueOf = (l: PortfolioLine) => l.market_value ?? l.position.shares * l.position.avg_cost;
  const weight = (v: number) => (total > 0 ? (v / total) * 100 : 0);
  const showDay = lines.some((l) => l.change_pct != null && Math.abs(l.change_pct) >= 0.005);
  const rows: PosRow[] = [...[...lines].sort((a, b) => valueOf(b) - valueOf(a)).map((line) => ({ kind: "line" as const, line })), { kind: "cash", value: cash }];
  const columns: Column<PosRow>[] = [
    {
      key: "ligne",
      header: "Ligne",
      width: showDay ? "19%" : "22%",
      render: (r) => r.kind === "cash"
        ? <span className="pos-line"><b>{cashName}</b></span>
        : <span className="pos-line"><b>{r.line.position.ticker}</b><small>{r.line.position.label}</small></span>,
    },
    { key: "parts", header: "Parts", numeric: true, width: showDay ? "8%" : "9%", hideBelow: "sm", render: (r) => (r.kind === "cash" ? "" : fmtNumber(r.line.position.shares, { maxDecimals: 4 })) },
    {
      key: "cours",
      header: "Cours",
      numeric: true,
      width: showDay ? "16%" : "18%",
      hideBelow: "sm",
      render: (r) => r.kind === "cash" ? "" : (
        <Cell2
          main={r.line.current_price != null ? fmtPrice(r.line.current_price) : "—"}
          sub={<span className="num">PRU {fmtPrice(r.line.position.avg_cost)}</span>}
        />
      ),
    },
    { key: "valeur", header: "Valeur", numeric: true, width: showDay ? "18%" : "20%", render: (r) => <Money value={r.kind === "cash" ? r.value : valueOf(r.line)} currency={currency} decimals={2} /> },
    {
      key: "poids",
      header: "Poids",
      width: showDay ? "11%" : "13%",
      hideBelow: "sm",
      render: (r) => {
        const w = weight(r.kind === "cash" ? r.value : valueOf(r.line));
        return <span className="pos-weight">{fmtPct(w)}<Gauge value={w} size={4} label="Poids dans le compte" /></span>;
      },
    },
    {
      key: "pv",
      header: "Plus-value",
      numeric: true,
      width: showDay ? "17%" : "18%",
      render: (r) => r.kind === "cash" || r.line.unrealized_gain == null ? <span className="pat-dash">—</span> : (
        <Cell2
          main={<Money value={r.line.unrealized_gain} currency={currency} signed tone="auto" />}
          sub={r.line.unrealized_gain_pct != null ? <span className="num">{fmtPct(r.line.unrealized_gain_pct, { signed: true })}</span> : undefined}
        />
      ),
    },
  ];
  if (showDay) {
    columns.push({
      key: "jour",
      header: "Jour",
      numeric: true,
      width: "11%",
      hideBelow: "md",
      render: (r) => r.kind === "cash" || r.line.change_pct == null ? "" : (
        <span className={r.line.change_pct > 0 ? "money-pos" : r.line.change_pct < 0 ? "money-neg" : ""}>{fmtPct(r.line.change_pct, { signed: true, decimals: 2 })}</span>
      ),
    });
  }
  return (
    <Card>
      <CardHeader title="Positions" action={actions} />
      {lines.length === 0 ? (
        empty
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => (r.kind === "cash" ? "cash" : r.line.position.id)}
            onRowClick={(r) => (r.kind === "cash" ? onCash() : onOpen(r.line))}
            rowLabel={(r) => (r.kind === "cash" ? `${cashName} : mettre à jour` : `${r.line.position.ticker} : détail et actions`)}
            caption="Positions du compte"
          />
        </>
      )}
    </Card>
  );
}

const OP_ICON: Record<OperationKind, GlyphName> = {
  versement: "in", retrait: "out", frais: "out", achat: "cart", vente: "coin", reglement: "cart", produit: "coin",
  dividende: "coin", interets: "percent", correction: "pencil", ligne: "pencil", point: "point", initial: "spark", releve: "check",
};

const PAGE = 8;

/** Journal replié ou déplié, retenu par appareil (préférence d'affichage). */
const OPS_OPEN_KEY = "scrat.compte.operations.open";

function readOpsOpen(): boolean {
  try {
    return localStorage.getItem(OPS_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOpsOpen(open: boolean) {
  try {
    localStorage.setItem(OPS_OPEN_KEY, open ? "1" : "0");
  } catch { /* stockage indisponible : l'état vaut pour la page */ }
}

/**
 * Journal des opérations. Sur ordinateur il est replié par défaut (une ligne :
 * nombre et date de la dernière), il s'ouvre au clic ou à Entrée ; dans
 * l'onglet « Opérations » du téléphone, l'onglet tient déjà lieu de repli.
 */
export function OperationsCard({
  ops, currency, onOpen, collapsible = true,
}: { ops: Operation[]; currency: string; onOpen: (op: Operation) => void; collapsible?: boolean }) {
  const phone = useIsPhone();
  const bodyId = useId();
  const [all, setAll] = useState(false);
  const [showSame, setShowSame] = useState(false);
  const [openPref, setOpenPref] = useState(readOpsOpen);
  const open = !collapsible || openPref;
  const hiddenSame = ops.filter((o) => o.kind === "releve").length;
  const visible = ops.filter((o) => showSame || o.kind !== "releve");
  const shown = all ? visible : visible.slice(0, PAGE);
  const latest = ops.find((o) => o.kind !== "releve");
  const toggle = () => {
    setOpenPref((v) => {
      writeOpsOpen(!v);
      return !v;
    });
  };

  const amount = (o: Operation) =>
    o.amount != null
      ? <Money value={o.amount} currency={currency} decimals={2} signed />
      : o.shares != null ? <span className="ops-shares">{sharesLabel(o.shares)}</span> : <span className="u-faint">—</span>;

  const count = visible.length;
  const allLink = open && count > PAGE ? (
    <button type="button" className="ui-link" onClick={() => setAll((v) => !v)}>
      {all ? "Réduire" : "Tout voir"}
      <Glyph name={all ? "up" : "right"} size={16} />
    </button>
  ) : undefined;
  const meta = (
    <span className="ops-toggle-meta">
      <span className="num">{count}</span>
      {latest && <> · dernière le {fmtDate(latest.date)}</>}
    </span>
  );

  return (
    <Card className={collapsible ? (open ? "ops-card ops-card--open" : "ops-card") : undefined}>
      {collapsible ? (
        <div className="ops-card-head">
          <h2 className="ui-card-title ops-toggle-title">
            <button type="button" className="ops-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
              <span className="ops-toggle-chev" aria-hidden="true" />
              Opérations
              {meta}
            </button>
          </h2>
          {allLink}
        </div>
      ) : (
        <CardHeader title={<>Opérations · <span className="num">{count}</span></>} action={allLink} />
      )}
      <div id={bodyId} hidden={!open}>
        {open && (
          <>
            {visible.length === 0 ? (
              <EmptyState compact icon="clock" title="Aucune opération" />
            ) : (
              <ul className="ops" aria-label="Journal des opérations">
                {!phone && (
                  <li className="ops-head label-micro" aria-hidden="true">
                    <span>Date</span><span>Opération</span><span>Détail</span><span>Montant</span>
                  </li>
                )}
                {shown.map((o) => (
                  <li key={o.key}>
                    <button type="button" className="ops-row" data-testid="op-row" onClick={() => onOpen(o)} aria-label={`${OPERATION_LABEL[o.kind]} du ${fmtDate(o.date)}`}>
                      {phone ? (
                        <>
                          <span className="ops-ic" aria-hidden="true"><Glyph name={OP_ICON[o.kind]} size={16} /></span>
                          <span className="pat-acct-text">
                            <span className="pat-acct-name">{OPERATION_LABEL[o.kind]}</span>
                            <span className="pat-acct-sub">
                              {fmtDate(o.date)}
                              {o.detail.length > 0 && <> · <RichText parts={o.detail} currency={currency} /></>}
                            </span>
                          </span>
                          <span className="ops-amount num">{amount(o)}</span>
                        </>
                      ) : (
                        <>
                          <span className="ops-date">{fmtDate(o.date)}</span>
                          <span className="ops-type">
                            <span className="ops-ic" aria-hidden="true"><Glyph name={OP_ICON[o.kind]} size={16} /></span>
                            {OPERATION_LABEL[o.kind]}
                          </span>
                          <span className="ops-detail"><RichText parts={o.detail} currency={currency} /></span>
                          <span className="ops-amount num">{amount(o)}</span>
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {hiddenSame > 0 && (
              <div className="ops-foot">
                <span className="pat-field-hint">
                  {showSame ? "Relevés sans changement affichés." : `${hiddenSame} relevé${hiddenSame > 1 ? "s" : ""} sans changement masqué${hiddenSame > 1 ? "s" : ""}.`}
                </span>
                <button type="button" className="ui-link" onClick={() => setShowSame((v) => !v)}>{showSame ? "Masquer" : "Afficher"}</button>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

export function TaxCard({
  plan, ceiling, currency, label, onFix, title = "Fiscalité du plan",
}: { plan: FiscalPlan | null; ceiling: CeilingView | null; currency: string; label: string; onFix?: () => void; title?: string }) {
  if (!plan && !ceiling) return null;
  return (
    <Card>
      <CardHeader title={title} />
      <div className="ui-stack" style={{ gap: 12 }}>
        {plan?.callout && (
          <Callout tone={plan.callout.tone} icon={plan.callout.icon}>
            <RichText parts={plan.callout.text} currency={currency} />
            {plan.callout.tone === "warn" && onFix && (
              <> <button type="button" className="ui-link" onClick={onFix}>Renseigner</button></>
            )}
          </Callout>
        )}
        {plan && plan.rows.length > 0 && (
          <KeyValueList rows={plan.rows.map((r) => ({ label: r.info ? <WithInfo info={r.info}>{r.label}</WithInfo> : r.label, value: r.value }))} />
        )}
      </div>
      {ceiling && (
        <>
          {plan && <div className="acct-kv-gap" />}
          <div className="label-micro">{ceiling.basis === "deposits" ? "Plafond de versements" : "Plafond de dépôt"}</div>
          <div className="acct-ceiling-row">
            <Money value={ceiling.used} currency={currency} />
            <small>sur <Money value={ceiling.ceiling} currency={currency} /></small>
          </div>
          {ceiling.full ? (
            // Le plafond est écrit juste au-dessus : la pastille seule.
            <CeilingGauge ceiling={ceiling} label={`Plafond — ${label}`} size={8} currency={currency} withAmount={false} />
          ) : (
            <Gauge
              value={ceiling.pct}
              size={8}
              label={`Plafond — ${label}`}
              start={<Pct value={ceiling.pct} decimals={0} />}
              end={<>reste <Money value={ceiling.remaining} currency={currency} /></>}
            />
          )}
        </>
      )}
      {plan?.note && <p className="acct-note"><RichText parts={plan.note} currency={currency} /></p>}
    </Card>
  );
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthYear = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;

export function GoalCard({
  account, current, proj, currency, onEdit,
}: { account: Account; current: number; proj: AccountProjection | undefined; currency: string; onEdit?: () => void }) {
  const edit = onEdit ? <IconButton icon="pencil" label="Modifier l'objectif" variant="ghost" onClick={onEdit} /> : undefined;
  if (account.target <= 0) {
    return (
      <Card>
        <CardHeader title="Objectif du compte" action={edit} />
        <EmptyState compact icon="target" title="Pas d'objectif" action={onEdit ? <Button variant="secondary" size="md" onClick={onEdit}>Fixer un objectif</Button> : undefined} />
      </Card>
    );
  }
  // Le libellé n'est pas borné (un compte à 103 % se dit 103 %, calc15) ; la barre, si.
  const pct = (current / account.target) * 100;
  const pace = proj && proj.monthly_avg_contribution > 0.5 && proj.estimated_target_date && pct < 100
    ? <>vers {monthYear(proj.estimated_target_date)} à <Money value={proj.monthly_avg_contribution} currency={currency} />/mois</>
    : pct >= 100 ? "objectif atteint" : undefined;
  return (
    <Card>
      <CardHeader title="Objectif du compte" action={edit} />
      <div className="acct-ceiling-row">
        <Money value={current} currency={currency} />
        <small>sur <Money value={account.target} currency={currency} /></small>
      </div>
      <Gauge value={pct} size={8} label="Progression vers l'objectif" start={<Pct value={pct} decimals={0} />} end={pace} />
    </Card>
  );
}

