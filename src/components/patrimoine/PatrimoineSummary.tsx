import { Link } from "react-router-dom";
import { Card, Money, StackedBar, type BarKind } from "../ui";
import { useMoney } from "../../utils/money";
import { fmtPct } from "../../utils/format";
import { fiscalitePath } from "../shell/routes";

/**
 * Patrimoine (filtré), net de sortie après l'impôt latent estimé, et la
 * répartition par groupe : barre séquentielle violette (la catégorie se lit à
 * son libellé, pas à sa teinte) et légende qui filtre la page.
 */
export interface SummarySlice {
  key: string;
  label: string;
  total: number;
  share: number;
  /** Lien de filtre (?groupe=…), absent en vue par classe. */
  href?: string;
}

export function PatrimoineSummary({
  total, exitTax, slices, currency,
}: { total: number; exitTax: number | null; slices: SummarySlice[]; currency: string }) {
  const money = useMoney();
  const seq = (i: number) => `seq-${Math.min(6, i + 1)}` as BarKind;
  return (
    <Card className="pat-summary">
      <div className="pat-summary-top">
        <div>
          <div className="label-micro">Patrimoine</div>
          <Money value={total} currency={currency} className="pat-summary-net" />
        </div>
        {exitTax == null ? (
          <Link to={fiscalitePath("sortie")} className="pat-summary-exit" title="Détail de l'impôt latent dans Fiscalité & foyer">
            <span className="label-micro">Net de sortie</span>
            <span className="num u-faint">—</span>
          </Link>
        ) : exitTax >= 0.5 && (
          <Link to={fiscalitePath("sortie")} className="pat-summary-exit" title="Détail de l'impôt latent dans Fiscalité & foyer">
            <span className="label-micro">Net de sortie</span>
            <Money value={total - exitTax} currency={currency} />
            <small>après {money(exitTax, currency, { text: true })} d'impôt</small>
          </Link>
        )}
      </div>
      {slices.length > 0 && (
        <>
          <StackedBar
            height={12}
            segments={slices.map((s, i) => ({ value: s.total, kind: seq(i), label: `${s.label} ${fmtPct(s.share, { decimals: 0 })}` }))}
            label={slices.map((s) => `${s.label} ${fmtPct(s.share, { decimals: 0 })}`).join(", ")}
          />
          <ul className="pat-legend">
            {slices.map((s, i) => {
              const body = (
                <>
                  <i className={`pat-swatch ui-bar-seg--${seq(i)}`} aria-hidden="true" />
                  {s.label} <span className="num">{fmtPct(s.share, { decimals: 0 })}</span>
                </>
              );
              return (
                <li key={s.key}>
                  {s.href ? <Link to={s.href} title={`Voir seulement : ${s.label}`}>{body}</Link> : <span className="pat-legend-item">{body}</span>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}
