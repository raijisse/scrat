import { Fragment } from "react";
import { useNavigate, useInRouterContext } from "react-router-dom";
import { Card, CardHeader, Cell2, DataTable, Money, type Column } from "../ui";
import { accountPath, patrimoinePath, propertyPath } from "../shell/routes";
import type { ExitTaxSummary, Member } from "./fiscalModel";

type Row =
  | { kind: "line" | "property"; id: string; label: string; sub: string; gain: number; regime: string; tax: number; net: number }
  | { kind: "exempt"; id: string; label: string; sub: string; net: number }
  | { kind: "other"; id: string; label: string; sub: string };

const DASH = <span className="u-faint">—</span>;

/** « TMI 30 % + flat tax » : passe à la ligne au « + », jamais au milieu d'un
 *  morceau. D'une traite, il débordait de 20 px sur l'impôt (1280 px). */
function RegimeText({ text }: { text: string }) {
  return (
    <>
      {text.split(" + ").map((part, i) => (
        <Fragment key={i}>
          {i > 0 && " + "}
          <span className="fisc-regime-part">{part}</span>
        </Fragment>
      ))}
    </>
  );
}

function NavTable({ rows, columns }: { rows: Row[]; columns: Column<Row>[] }) {
  const navigate = useNavigate();
  return (
    <DataTable
      className="fisc-exit-table"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      caption="Impôt latent et valeur nette de sortie par compte"
      onRowClick={(r) =>
        navigate(
          r.kind === "line" ? accountPath(r.id)
            : r.kind === "property" ? propertyPath(r.id)
            : r.kind === "exempt" ? patrimoinePath({ groupe: "livrets" }) : "/patrimoine",
        )
      }
      rowLabel={(r) => `Ouvrir ${r.label}`}
      showTotal
    />
  );
}

/** Les règles du calcul, derrière l'icône du sous-titre. */
const EXIT_TAX_INFO =
  "Si tout était retiré aujourd'hui, estimé. Taux 2026. Flat tax (PFU) : 12,8 % d'impôt + 18,6 % de prélèvements sociaux (PS). PEA : PS seuls après 5 ans. Assurance-vie : 12,8 % + PS 17,2 % ; après 8 ans, abattement puis 7,5 %. PER : versements déduits à la TMI, gains à la flat tax. PEE : PS seuls. Crypto : flat tax. Résidence secondaire ou locatif : 19 % + PS 17,2 % sur la plus-value, après abattement pour durée de détention. PEL : non estimé.";

export function ExitTaxCard({
  summary,
  members,
  foyer,
  currency,
  className,
  id,
}: {
  summary: ExitTaxSummary;
  members: Member[];
  foyer: boolean;
  currency: string;
  className?: string;
  /** Ancre visée par les liens « Net de sortie › ». */
  id?: string;
}) {
  const inRouter = useInRouterContext();
  const who = (id: string) => members.find((m) => m.id === id)?.name ?? "";
  const rows: Row[] = summary.lines.map((l) => ({
    kind: "line",
    id: l.accountId,
    label: l.label,
    sub: foyer ? who(l.owner) : l.sub,
    gain: l.gain,
    regime: l.regimeText,
    tax: l.tax,
    net: l.net,
  }));
  for (const p of summary.properties) {
    rows.push({
      kind: "property", id: p.propertyId, label: p.label, sub: p.usage === "locatif" ? "locatif" : "résidence secondaire",
      gain: p.gain, regime: "PV immobilière", tax: p.tax, net: p.net,
    });
  }
  if (summary.exempt.count > 0) {
    rows.push({
      kind: "exempt",
      id: "exempt",
      label: "Livrets réglementés",
      sub: `${summary.exempt.count} compte${summary.exempt.count > 1 ? "s" : ""}`,
      net: summary.exempt.value,
    });
  }
  if (summary.others.count > 0) {
    rows.push({ kind: "other", id: "others", label: "Autres enveloppes", sub: summary.others.kinds.join(", ") });
  }

  const columns: Column<Row>[] = [
    {
      key: "account",
      header: "Compte",
      width: "26%",
      render: (r) => <Cell2 main={r.label} sub={r.sub} strong />,
      total: <span className="u-strong">Total estimé</span>,
    },
    {
      key: "gain",
      header: "Gain",
      numeric: true,
      width: "18%",
      hideBelow: "sm",
      render: (r) => (r.kind === "line" || r.kind === "property" ? <Money value={r.gain} currency={currency} signed tone="auto" /> : DASH),
    },
    {
      key: "regime",
      header: "Régime",
      width: "19%",
      hideBelow: "sm",
      render: (r) => (
        <span className="u-muted fisc-regime">
          {r.kind === "line" || r.kind === "property" ? <RegimeText text={r.regime} /> : r.kind === "exempt" ? "exonérés" : "non estimé"}
        </span>
      ),
    },
    {
      key: "tax",
      header: "Impôt",
      numeric: true,
      width: "16%",
      render: (r) => (r.kind === "other" ? DASH : <Money value={r.kind === "exempt" ? 0 : r.tax} currency={currency} />),
      total: summary.unknown ? DASH : <Money value={summary.totalTax} currency={currency} />,
    },
    {
      key: "net",
      header: "Net",
      numeric: true,
      width: "21%",
      render: (r) => (r.kind === "other" ? DASH : <Money value={r.net} currency={currency} />),
    },
  ];

  return (
    <Card stretch className={className} id={id}>
      <CardHeader
        title="Impôt latent et valeur nette de sortie"
        info={EXIT_TAX_INFO}
      />
      {inRouter ? (
        <NavTable rows={rows} columns={columns} />
      ) : (
        <DataTable className="fisc-exit-table" columns={columns} rows={rows} rowKey={(r) => r.id} showTotal />
      )}
    </Card>
  );
}
