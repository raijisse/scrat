import { Fragment } from "react";
import { useNavigate, useInRouterContext } from "react-router-dom";
import { Card, CardHeader, Cell2, DataTable, Money, type Column } from "../ui";
import { accountPath, patrimoinePath, propertyPath } from "../shell/routes";
import type { ExitTaxSummary, Member } from "./fiscalModel";

type Row =
  | { kind: "line" | "property"; id: string; label: string; sub: string; gain: number; regime: string; tax: number; net: number }
  | { kind: "exempt" | "residence" | "unestimated"; id: string; label: string; sub: string; net: number }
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
            : r.kind === "property" || r.kind === "residence" || r.kind === "unestimated" ? propertyPath(r.id)
            : r.kind === "exempt" ? patrimoinePath({ groupe: "livrets" }) : "/patrimoine",
        )
      }
      rowLabel={(r) => `Ouvrir ${r.label}`}
    />
  );
}

/** Les règles du calcul, derrière l'icône du sous-titre. */
const EXIT_TAX_INFO =
  "Si tout était retiré aujourd'hui, estimé. Taux 2026. Flat tax (PFU) : 12,8 % d'impôt + 18,6 % de prélèvements sociaux (PS). PEA : PS seuls après 5 ans. Assurance-vie : 12,8 % + PS 17,2 % ; après 8 ans, abattement puis 7,5 %. PER : versements déduits à la TMI, gains à la flat tax. PEE : PS seuls. Crypto : flat tax. Résidence secondaire ou locatif : 19 % + PS 17,2 % sur la plus-value, après abattement pour durée de détention. PEL : non estimé.";

/**
 * Si tout était retiré aujourd'hui : le net de sortie et l'impôt latent en
 * tête (seule place de ces deux chiffres sur la page), puis le détail par
 * compte et par bien. La résidence principale y figure, exonérée : les nets
 * du tableau retombent sur le net de sortie.
 */
export function ExitTaxCard({
  summary,
  members,
  foyer,
  gross,
  latentTax,
  currency,
  className,
  id,
}: {
  summary: ExitTaxSummary;
  members: Member[];
  foyer: boolean;
  /** Patrimoine avant impôt. */
  gross: number;
  /** null : un versé inconnu, « — ». */
  latentTax: number | null;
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
  for (const r of summary.otherProperties) {
    rows.push(
      r.reason === "principale"
        ? { kind: "residence", id: r.propertyId, label: r.label, sub: "résidence principale", net: r.net }
        : { kind: "unestimated", id: r.propertyId, label: r.label, sub: r.reason === "usage" ? "usage à renseigner" : "date d'achat à renseigner", net: r.net },
    );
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
          {r.kind === "line" || r.kind === "property" ? <RegimeText text={r.regime} />
            : r.kind === "exempt" ? "exonérés" : r.kind === "residence" ? "exonérée" : "non estimé"}
        </span>
      ),
    },
    {
      key: "tax",
      header: "Impôt",
      numeric: true,
      width: "16%",
      render: (r) =>
        r.kind === "other" || r.kind === "unestimated" ? DASH : <Money value={r.kind === "line" || r.kind === "property" ? r.tax : 0} currency={currency} />,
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
      <CardHeader title="Si tout était retiré aujourd'hui" info={EXIT_TAX_INFO} />
      <div className="fisc-exit-head">
        <div className="fisc-exit-fig">
          <span className="label-micro">Net de sortie</span>
          {latentTax == null ? DASH : <Money value={gross - latentTax} currency={currency} size="lg" />}
        </div>
        <div className="fisc-exit-fig">
          <span className="label-micro">Impôt latent</span>
          {latentTax == null ? DASH : <Money value={latentTax} currency={currency} size="lg" />}
        </div>
      </div>
      <p className="fisc-exit-sub">
        {latentTax == null ? "versé inconnu" : <>avant impôt <Money value={gross} currency={currency} /></>}
      </p>
      {inRouter ? (
        <NavTable rows={rows} columns={columns} />
      ) : (
        <DataTable className="fisc-exit-table" columns={columns} rows={rows} rowKey={(r) => r.id} />
      )}
    </Card>
  );
}
