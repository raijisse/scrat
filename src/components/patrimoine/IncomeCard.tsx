import { Card, CardHeader, Money } from "../ui";
import { useMoney } from "../../utils/money";
import type { MonthIncome } from "../../utils/livrets";
import "./IncomeCard.css";

/**
 * Revenus des 12 derniers mois : dividendes bruts (date de détachement) et
 * intérêts des livrets courus chaque mois, versés le 31/12. Deux estimations,
 * dites comme telles. Rien à montrer : la carte ne s'affiche pas.
 */

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthLabel = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;

export function IncomeCard({
  rows, currency, className, interestLabel = "Intérêts des livrets",
}: {
  rows: MonthIncome[];
  currency: string;
  className?: string;
  /** « Intérêts » quand un fonds euros s'y ajoute aux livrets. */
  interestLabel?: string;
}) {
  const money = useMoney();
  const dividends = rows.reduce((t, r) => t + r.dividends, 0);
  const interest = rows.reduce((t, r) => t + r.interest, 0);
  const total = dividends + interest;
  if (total < 0.5) return null;
  const max = Math.max(...rows.map((r) => r.dividends + r.interest));
  const h = (v: number) => (max > 0 ? `${(v / max) * 100}%` : "0");
  const text = (v: number) => money(v, currency, { text: true });
  const detail = (r: MonthIncome) =>
    [r.dividends >= 0.5 && `${text(r.dividends)} de dividendes`, r.interest >= 0.5 && `${text(r.interest)} d'intérêts`]
      .filter(Boolean)
      .join(", ") || "rien";

  return (
    <Card className={className ? `inc-card ${className}` : "inc-card"}>
      <CardHeader
        title="Revenus"
        info="Brut, estimé. Les intérêts courent chaque mois et sont versés le 31/12."
        sub="12 derniers mois"
        action={<Money value={total} currency={currency} size="md" />}
      />
      <div className="inc-body">
        <div className="inc-bars" aria-hidden="true">
          {rows.map((r) => (
            <div key={r.month} className="inc-col" title={`${monthLabel(r.month)} : ${detail(r)}`}>
              <div className="inc-stack">
                {r.interest > 0 && <span className="inc-seg inc-seg--int" style={{ height: h(r.interest) }} />}
                {r.dividends > 0 && <span className="inc-seg inc-seg--div" style={{ height: h(r.dividends) }} />}
              </div>
              <span className="inc-month">{MONTHS[+r.month.slice(5, 7) - 1].charAt(0).toUpperCase()}</span>
            </div>
          ))}
        </div>
        <div className="inc-side">
          <ul className="ui-legend inc-legend">
            {dividends >= 0.5 && (
              <li className="ui-legend-item">
                <i className="inc-swatch inc-seg--div" aria-hidden="true" />
                Dividendes <Money value={dividends} currency={currency} />
              </li>
            )}
            {interest >= 0.5 && (
              <li className="ui-legend-item">
                <i className="inc-swatch inc-seg--int" aria-hidden="true" />
                {interestLabel} <Money value={interest} currency={currency} />
              </li>
            )}
          </ul>
        </div>
      </div>
      {/* Masquée par son conteneur : une table ignore height et overflow, en
          .sr-only elle gardait sa hauteur et allongeait la page sous la carte. */}
      <div className="sr-only">
        <table>
          <caption>Revenus par mois, 12 derniers mois</caption>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}>
                <th scope="row">{monthLabel(r.month)}</th>
                <td>{detail(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
