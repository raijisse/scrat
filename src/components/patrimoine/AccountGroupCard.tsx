import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Card, Cell2, DataTable, Glyph, Money, ReadingDate, type Column, type GlyphName } from "../ui";
import { accountPath, propertyPath } from "../shell/routes";
import { useIsPhone } from "../../platform";
import { useMoney } from "../../utils/money";
import { fmtPct } from "../../utils/format";
import { fmtSince } from "../../utils/perfDisplay";
import { frenchDay } from "../../utils/growth";
import { ENVELOPE_LONG } from "../../utils/accountRows";
import { todayLocalIso } from "../../utils/dates";
import { CeilingGauge, FiscalBadgeView, OwnerAvatar, OwnersAvatar, PerfCell, perfShort, useOwners } from "./AccountCells";
import { fiscalBadge, type TaxSavingLine } from "./fiscal";
import type { ClassGroup, ClassPiece, Group, PatrimoineLine, PropertyLine } from "./patrimoineModel";

/**
 * Un groupe de la page Patrimoine : en-tête (tuile, nom, total, part du
 * patrimoine), puis le tableau dense (greffe « Pro ») sur ordinateur, une
 * liste de lignes à deux niveaux sur téléphone. Toute la ligne ouvre la
 * fiche ; aucun contrôle n'y est imbriqué (ux-m08).
 */

interface Common {
  /** Rang de couleur (1 = groupe le plus lourd). */
  rank: number;
  currency: string;
  /** Vue foyer : avatar du titulaire sur chaque ligne. */
  foyer: boolean;
  /** Bouton d'ajout sous le tableau (« Ajouter un bien »). */
  footer?: ReactNode;
}

function GroupHead({ glyph, label, desc, total, share, rank, currency }: { glyph: GlyphName; label: string; desc: string; total: number; share: number; rank: number; currency: string }) {
  return (
    <header className="pat-group-head">
      <span className={`pat-tile pat-tile--seq-${Math.min(6, rank)}`} aria-hidden="true">
        <Glyph name={glyph} size={20} />
      </span>
      <div>
        <h2 className="pat-group-name">{label}</h2>
        {desc && <p className="pat-group-desc">{desc}</p>}
      </div>
      <div className="pat-group-total">
        <Money value={total} currency={currency} />
        <span className="pat-group-share">{fmtPct(share)}<span className="pat-group-share-long"> du patrimoine</span></span>
      </div>
    </header>
  );
}

const lineHref = (l: PatrimoineLine) => (l.kind === "account" ? accountPath(l.id) : propertyPath(l.id));

/** « Détenu à 50/50 », « Détenu à 100 % », « Ta part : 45 % ». */
function holdingLabel(p: PropertyLine): string {
  if (p.holders.length === 2) return `Détenu à ${Math.round(p.holders[0].share * 100)}/${Math.round(p.holders[1].share * 100)}`;
  return `Détenu à ${fmtPct(p.share * 100, { decimals: 0 })}`;
}

function propertySub(p: PropertyLine): string {
  return p.reading ? `${holdingLabel(p)} · estimé le ${frenchDay(p.reading, true)}` : holdingLabel(p);
}

const monthYear = (iso: string) => fmtSince(iso, "0000-01-01").replace(/^\S+ /, "");

export function EnvelopeGroupCard({
  group, period, taxSavingOf, year, ...c
}: Common & { group: Group; period: string; taxSavingOf: (profileId: string) => TaxSavingLine | null; year: string }) {
  const navigate = useNavigate();
  const phone = useIsPhone();
  const money = useMoney();
  const owners = useOwners();

  const name = (l: PatrimoineLine) => (l.kind === "account" ? l.account.label : l.label);
  // Sous-titre : titulaire (foyer) puis nom long de l'enveloppe s'il apporte quelque chose.
  const sub = (l: PatrimoineLine) => {
    if (l.kind === "property") return propertySub(l);
    const long = ENVELOPE_LONG[l.account.envelope_type];
    const env = long === l.account.label || l.account.envelope_type === "other" ? "" : long;
    return [c.foyer ? owners(l.ownerId).name : "", env].filter(Boolean).join(" · ");
  };

  const fiscalCell = (l: PatrimoineLine) => {
    if (l.kind === "property") {
      return (
        <span className="pat-ceiling">
          <span>
            Valeur <Money value={l.value} currency={c.currency} /> · reste dû <Money value={l.crd} currency={c.currency} />
          </span>
        </span>
      );
    }
    if (l.ceiling) return <CeilingGauge ceiling={l.ceiling} label={`Plafond — ${l.account.label}`} currency={c.currency} />;
    const badge = fiscalBadge(l.account, l.maturity, { taxSaving: taxSavingOf(l.ownerId), year });
    return badge ? <FiscalBadgeView badge={badge} currency={c.currency} /> : <span className="pat-dash">—</span>;
  };

  const perfCell = (l: PatrimoineLine) => {
    if (l.kind === "account") return <PerfCell perf={l.perf} currency={c.currency} />;
    if (!l.reval) return <PerfCell perf={{ kind: "none", reason: "untracked", since: null }} />;
    return (
      <div className="ui-perf ui-perf--cell ui-perf--end" title="Réestimation de la valeur du bien : une estimation, pas un prix de marché">
        <span className="ui-perf-main"><Money value={l.reval.gain} currency={c.currency} signed tone="auto" /></span>
        <span className="ui-perf-sub">réestimé depuis {monthYear(l.reval.since)}</span>
      </div>
    );
  };

  if (phone) {
    return (
      <Card variant="flush" className="pat-group">
        <GroupHead glyph={group.glyph} label={group.label} desc={group.desc} total={group.total} share={group.share} rank={c.rank} currency={c.currency} />
        <ul className="pat-list">
          {group.lines.map((l) => {
            const p = l.kind === "account" ? perfShort(l.perf) : { text: "", hint: "", tone: "" as const };
            const hint = l.kind === "account" && l.ceiling
              ? l.ceiling.full ? "Plafond atteint" : `${fmtPct(l.ceiling.pct, { decimals: 0 })} du plafond`
              : l.kind === "account" ? ENVELOPE_LONG[l.account.envelope_type] : holdingLabel(l);
            return (
              <li key={l.id}>
                <Link to={lineHref(l)} className={c.foyer ? "pat-row" : "pat-row pat-row--plain"} aria-label={`Ouvrir ${name(l)}`}>
                  {c.foyer && (l.kind === "account" ? <OwnerAvatar profileId={l.ownerId} /> : <OwnersAvatar profileIds={l.holders.map((h) => h.profileId)} />)}
                  <span className="pat-acct-text">
                    <span className="pat-acct-name">{name(l)}</span>
                    <span className={`pat-acct-sub${l.kind === "account" && l.ceiling?.full ? " pat-row-sub-warn" : ""}`}>
                      {hint}
                      {l.reading && <>{hint ? " · " : ""}<span className="pat-nowrap">{fmtSince(l.reading, todayLocalIso())}</span></>}
                    </span>
                  </span>
                  <span className="pat-row-right">
                    <Money value={l.balance} currency={c.currency} decimals={l.kind === "account" ? 2 : 0} />
                    {p.text && (
                      <span className="pat-row-perf">
                        <span className={p.tone}>{p.text}</span> <span className="pat-row-perf-hint">{p.hint}</span>
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        {c.footer && <div className="pat-group-add">{c.footer}</div>}
      </Card>
    );
  }

  const columns: Column<PatrimoineLine>[] = [
    {
      key: "compte",
      header: "Compte",
      width: "22%",
      render: (l) => (
        <span className="pat-acct">
          {c.foyer && (l.kind === "account" ? <OwnerAvatar profileId={l.ownerId} /> : <OwnersAvatar profileIds={l.holders.map((h) => h.profileId)} />)}
          <span className="pat-acct-text">
            <span className="pat-acct-name">{name(l)}</span>
            {sub(l) && <span className="pat-acct-sub">{sub(l)}</span>}
          </span>
        </span>
      ),
    },
    {
      key: "solde",
      header: "Solde",
      numeric: true,
      width: "13%",
      render: (l) => <Money value={l.balance} currency={c.currency} decimals={l.kind === "account" ? 2 : 0} />,
    },
    {
      key: "var",
      header: <span title="Variation du solde sur la période, versements compris">Var. {period}</span>,
      numeric: true,
      width: "13%",
      hideBelow: "md",
      render: (l) => {
        if (!l.variation) return <span className="pat-dash">—</span>;
        const v = l.variation;
        const subText = v.added
          ? "ajouté au suivi"
          : "versements" in v && Math.abs(v.versements) >= 0.5
            ? <>dont <Money value={v.versements} currency={c.currency} /> versés</>
            : l.kind === "property" ? "part nette" : "sans versement";
        // Une variation de solde mêle versements et valorisation : jamais verte.
        return <Cell2 main={<Money value={v.delta} currency={c.currency} signed className="pat-var" />} sub={subText} />;
      },
    },
    {
      key: "perf",
      header: <span title="Rendement cumulé depuis le début du suivi (taux de rendement interne), %/an au-delà d'un an">Rendement</span>,
      align: "right",
      width: "16%",
      render: perfCell,
    },
    {
      key: "poids",
      header: <span title="Part du patrimoine affiché">Poids</span>,
      numeric: true,
      width: "7%",
      hideBelow: "md",
      render: (l) => <span className="pat-muted">{fmtPct(l.weight)}</span>,
    },
    {
      key: "fisc",
      header: "Plafond · échéance",
      width: "19%",
      render: fiscalCell,
    },
    {
      key: "releve",
      header: <span title="Dernière mise à jour du solde ; en ambre au-delà de deux mois">Relevé</span>,
      align: "right",
      width: "7%",
      hideBelow: "md",
      render: (l) => <ReadingDate date={l.reading} />,
    },
    { key: "go", header: <span className="sr-only">Ouvrir</span>, width: "28px", align: "right", render: () => <span className="pat-chev"><Glyph name="right" size={18} /></span> },
  ];

  return (
    <Card variant="flush" className="pat-group">
      <GroupHead glyph={group.glyph} label={group.label} desc={group.desc} total={group.total} share={group.share} rank={c.rank} currency={c.currency} />
      <div className="pat-group-table">
        <DataTable
          columns={columns}
          rows={group.lines}
          rowKey={(l) => l.id}
          onRowClick={(l) => navigate(lineHref(l))}
          rowLabel={(l) => `Ouvrir ${name(l)} — ${money(l.balance, c.currency, { text: true })}`}
          caption={group.label}
        />
      </div>
      {c.footer && <div className="pat-group-add">{c.footer}</div>}
    </Card>
  );
}

/** Vue « par classe d'actifs » : la part espèces et les lignes de chaque compte. */
export function ClassGroupCard({ group, ...c }: Common & { group: ClassGroup }) {
  const navigate = useNavigate();
  const phone = useIsPhone();
  const href = (p: ClassPiece) => (p.target === "account" ? accountPath(p.targetId) : propertyPath(p.targetId));

  if (phone) {
    return (
      <Card variant="flush" className="pat-group">
        <GroupHead glyph={group.glyph} label={group.label} desc={group.desc} total={group.total} share={group.share} rank={c.rank} currency={c.currency} />
        <ul className="pat-list">
          {group.lines.map((p) => (
            <li key={p.id}>
              <Link to={href(p)} className={c.foyer && p.ownerId ? "pat-row" : "pat-row pat-row--plain"} aria-label={`Ouvrir ${p.label}`}>
                {c.foyer && p.ownerId && <OwnerAvatar profileId={p.ownerId} />}
                <span className="pat-acct-text">
                  <span className="pat-acct-name">{p.label}</span>
                  <span className="pat-acct-sub">{p.sub}</span>
                </span>
                <span className="pat-row-right">
                  <Money value={p.balance} currency={c.currency} />
                  <span className="pat-row-perf">{fmtPct(p.weight)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  const columns: Column<ClassPiece>[] = [
    {
      key: "compte",
      header: "Compte",
      width: "52%",
      render: (p) => (
        <span className="pat-acct">
          {c.foyer && (p.ownerId ? <OwnerAvatar profileId={p.ownerId} /> : <span style={{ width: 28 }} />)}
          <span className="pat-acct-text">
            <span className="pat-acct-name">{p.label}</span>
            <span className="pat-acct-sub">{p.sub}</span>
          </span>
        </span>
      ),
    },
    { key: "montant", header: "Montant", numeric: true, width: "22%", render: (p) => <Money value={p.balance} currency={c.currency} /> },
    { key: "poids", header: "Poids", numeric: true, width: "18%", render: (p) => <span className="pat-muted">{fmtPct(p.weight)}</span> },
    { key: "go", header: <span className="sr-only">Ouvrir</span>, width: "28px", align: "right", render: () => <span className="pat-chev"><Glyph name="right" size={18} /></span> },
  ];
  return (
    <Card variant="flush" className="pat-group">
      <GroupHead glyph={group.glyph} label={group.label} desc={group.desc} total={group.total} share={group.share} rank={c.rank} currency={c.currency} />
      <div className="pat-group-table">
        <DataTable columns={columns} rows={group.lines} rowKey={(p) => p.id} onRowClick={(p) => navigate(href(p))} rowLabel={(p) => `Ouvrir ${p.label}`} caption={group.label} />
      </div>
    </Card>
  );
}

