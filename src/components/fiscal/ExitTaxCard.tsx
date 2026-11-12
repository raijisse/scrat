import { useNavigate, useInRouterContext } from "react-router-dom";
import { Card, CardHeader, Cell2, DataTable, InfoTip, Money, type Column } from "../ui";
import { fmtPct } from "../../utils/format";
import { accountPath, patrimoinePath } from "../shell/routes";
import type { ExitTaxSummary, Member } from "./fiscalModel";

type Row =
  | { kind: "line"; id: string; label: string; sub: string; gain: number; regime: string; tax: number; net: number }
  | { kind: "exempt"; id: string; label: string; sub: string; net: number }
  | { kind: "other"; id: string; label: string; sub: string };

const DASH = <span className="u-faint">—</span>;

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
        navigate(r.kind === "line" ? accountPath(r.id) : r.kind === "exempt" ? patrimoinePath({ groupe: "livrets" }) : "/patrimoine")
      }
      rowLabel={(r) => `Ouvrir ${r.label}`}
      showTotal
    />
  );
}

/** Tableau dense (greffe « Pro ») : ce que coûterait un retrait total, compte par compte. */
/** Les règles du calcul, derrière l'icône du sous-titre. */
const EXIT_TAX_INFO =
  "Taux 2026 (LFSS 2026). PFU : 12,8 % d'impôt + 18,6 % de prélèvements sociaux (PS). PEA : gain = valeur − versements ; après 5 ans, PS seuls. CTO : plus-values latentes, moins-values déduites. Assurance-vie, PER, PEE et crypto : non estimés.";

export function ExitTaxCard({
  summary,
  members,
  foyer,
  currency,
  className,
}: {
  summary: ExitTaxSummary;
  members: Member[];
  foyer: boolean;
  currency: string;
  className?: string;
}) {
  const inRouter = useInRouterContext();
  const who = (id: string) => members.find((m) => m.id === id)?.name ?? "";
  const rows: Row[] = summary.lines.map((l) => ({
    kind: "line",
    id: l.accountId,
    label: l.label,
    sub: foyer ? who(l.owner) : l.regime === "ps" ? "plus de 5 ans" : l.type === "cto" ? "compte-titres" : "moins de 5 ans",
    gain: l.gain,
    regime: `${l.regime === "ps" ? "PS" : "PFU"} · ${fmtPct(l.rate, { ratio: true, decimals: 1 })}`,
    tax: l.tax,
    net: l.net,
  }));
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
      render: (r) => (r.kind === "line" ? <Money value={r.gain} currency={currency} signed tone="auto" /> : DASH),
    },
    {
      key: "regime",
      header: "Régime",
      width: "19%",
      hideBelow: "sm",
      render: (r) => <span className="u-muted fisc-regime">{r.kind === "line" ? r.regime : r.kind === "exempt" ? "exonérés" : "non estimé"}</span>,
    },
    {
      key: "tax",
      header: "Impôt",
      numeric: true,
      width: "16%",
      render: (r) => (r.kind === "other" ? DASH : <Money value={r.kind === "line" ? r.tax : 0} currency={currency} />),
      total: <Money value={summary.totalTax} currency={currency} />,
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
    <Card stretch className={className}>
      <CardHeader
        title="Impôt latent et valeur nette de sortie"
        sub={
          <>
            Si tout était retiré aujourd'hui · estimé{"\u00a0"}<InfoTip label="Calcul de l'impôt latent" text={EXIT_TAX_INFO} />
          </>
        }
      />
      {inRouter ? (
        <NavTable rows={rows} columns={columns} />
      ) : (
        <DataTable className="fisc-exit-table" columns={columns} rows={rows} rowKey={(r) => r.id} showTotal />
      )}
    </Card>
  );
}
