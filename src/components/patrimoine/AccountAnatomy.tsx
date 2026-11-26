import type { ReactNode } from "react";
import { useIsPhone } from "../../platform";
import { Money } from "../Money";
import { InfoTip } from "../ui/InfoTip";
import { anatomy, type AnatomyKey } from "./anatomy";
import "./AccountAnatomy.css";

/**
 * L'anatomie du compte : versé net, ce qu'il a rapporté (net d'impôt), l'impôt
 * de sortie, et le reste jusqu'à l'objectif, sur une seule barre. Au-dessus,
 * les accolades du net de sortie et de l'impôt, l'objectif à droite ; dessous,
 * la plus-value et le rythme vers l'objectif. Au téléphone, une légende en
 * liste remplace les libellés posés.
 */
interface Props {
  balance: number;
  versed: number;
  /** Impôt de sortie estimé ; null s'il ne l'est pas. */
  tax: number | null;
  /** « Impôt · 31,4 % », « Impôt à la sortie ». */
  taxLabel: string;
  /** « Plus-value », « Intérêts », « Intérêts et gains ». */
  gainLabel: string;
  /** % des versements (null : non affiché, livret). */
  gainPct: number | null;
  /** 0 : pas d'objectif. */
  target: number;
  /** Rythme vers l'objectif : le mois estimé et l'effort mensuel, ou null. */
  pace: { when: string; monthly: number } | null;
  /** Sous le net de sortie et sous l'impôt (PEA de moins de 5 ans : leur
   *  valeur dès l'échéance). */
  netNote?: ReactNode;
  taxNote?: ReactNode;
  /** Définitions, derrière une icône : le libellé dit quoi, l'icône dit comment. */
  info?: { versed?: string; tax?: string; net?: string; taxName: string };
  /** Toucher l'objectif le modifie. */
  onGoal?: () => void;
  currency: string;
}

const pct = (v: number) => `${v.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
const signedPct = (v: number) => `${v >= 0 ? "+" : "−"}${pct(Math.abs(v))}`;

export function AccountAnatomy(p: Props) {
  const phone = useIsPhone();
  const tip = (label: string, text?: string) => (text ? <InfoTip label={label} text={text} /> : null);
  const a = anatomy({ balance: p.balance, versed: p.versed, tax: p.tax, target: p.target });
  const x = (v: number) => `${(v / a.scale) * 100}%`;
  const w = (from: number, to: number) => `${((to - from) / a.scale) * 100}%`;
  const seg = (k: AnatomyKey) => a.segs.find((s) => s.key === k);
  const verse = seg("verse");
  const gain = seg("gain");
  const tax = seg("tax");
  const loss = seg("loss");
  const rest = seg("rest");
  const g = p.balance - p.versed;
  const goalPct = p.target > 0 ? (p.balance / p.target) * 100 : null;
  // Le versé net se dit dans son segment quand il a la place, sinon dessous.
  const versedInside = !!verse && verse.to / a.scale > 0.24;

  const objective = p.target > 0 && (
    <>
      <Money value={p.target} currency={p.currency} />
      <span>Objectif · {pct(Math.round(goalPct!))}</span>
    </>
  );

  return (
    <section className="ana" aria-label="Anatomie du compte">
      {!phone && (<>
      <div className="ana-top">
        {a.net != null && (
          <div className="ana-lab" style={{ left: 0 }}>
            <Money value={a.net} currency={p.currency} />
            <span>Net de sortie {tip("Valeur nette de sortie", p.info?.net)}</span>
            {p.netNote && <span className="ana-note">{p.netNote}</span>}
          </div>
        )}
        {tax && (
          <div className={`ana-lab${tax.from / a.scale > 0.72 && p.target > 0 ? " ana-lab--mid" : ""}`} style={{ left: x(tax.from) }}>
            <Money value={tax.to - tax.from} currency={p.currency} />
            <span>{p.taxLabel} {tip(p.info?.taxName ?? "Impôt", p.info?.tax)}</span>
            {p.taxNote && <span className="ana-note">{p.taxNote}</span>}
          </div>
        )}
        {objective &&
          (p.onGoal ? (
            <button type="button" className="ana-lab ana-lab--r ana-goal" onClick={p.onGoal} aria-label="Modifier l'objectif">
              {objective}
            </button>
          ) : (
            <div className="ana-lab ana-lab--r">{objective}</div>
          ))}
      </div>
      <div className="ana-brackets" aria-hidden="true">
        {a.net != null && <i className="ana-br" style={{ left: 0, width: x(Math.min(a.net, p.balance)) }} />}
        {tax && <i className="ana-br ana-br--tax" style={{ left: x(tax.from), width: w(tax.from, tax.to) }} />}
      </div>
      <div className="ana-bar">
        <span className="sr-only">{summary(p, a.net)}</span>
        {verse && (
          <i className="ana-seg ana-seg--verse" style={{ left: 0, width: w(verse.from, verse.to) }}>
            {versedInside && !phone && (
              <span className="ana-in">
                <Money value={p.versed} currency={p.currency} /> <span>Versé net</span> {tip("Versé net", p.info?.versed)}
              </span>
            )}
          </i>
        )}
        {gain && <i className="ana-seg ana-seg--gain" style={{ left: x(gain.from), width: w(gain.from, gain.to) }} />}
        {tax && <i className="ana-seg ana-seg--tax" style={{ left: x(tax.from), width: w(tax.from, tax.to) }} />}
        {loss && <i className="ana-seg ana-seg--loss" style={{ left: x(loss.from), width: w(loss.from, loss.to) }} />}
        {rest && <i className="ana-seg ana-seg--rest" style={{ left: x(rest.from), width: w(rest.from, rest.to) }} />}
      </div>
      <div className="ana-bot">
        {!versedInside && (
          <div className="ana-lab" style={{ left: 0 }}>
            <Money value={p.versed} currency={p.currency} />
            <span>Versé net {tip("Versé net", p.info?.versed)}</span>
          </div>
        )}
        {(gain || loss || (tax && g > 0)) && (
          <div className="ana-lab" style={{ left: x(Math.min(p.versed, p.balance)) }}>
            <Money value={g} currency={p.currency} signed tone="auto" />
            <span>
              {g < 0 ? "Moins-value" : p.gainLabel}
              {p.gainPct != null && ` · ${signedPct(p.gainPct)}`}
            </span>
          </div>
        )}
        {p.pace && (
          <div className="ana-lab ana-lab--r">
            <b>{p.pace.when}</b>{" "}
            <span><Money value={p.pace.monthly} currency={p.currency} />/mois</span>
          </div>
        )}
      </div>
      </>)}
      {phone && (
      <ul className="ana-legend">
        <li><i className="ana-sw ana-seg--verse" aria-hidden="true" /><span>Versé net {tip("Versé net", p.info?.versed)}</span><Money value={p.versed} currency={p.currency} /></li>
        <li>
          <i className={`ana-sw ${g < 0 ? "ana-seg--loss" : "ana-seg--gain"}`} aria-hidden="true" />
          <span>{g < 0 ? "Moins-value" : p.gainLabel}{p.gainPct != null && ` · ${signedPct(p.gainPct)}`}</span>
          <Money value={g} currency={p.currency} signed tone="auto" />
        </li>
        {tax && (
          <li>
            <i className="ana-sw ana-seg--tax" aria-hidden="true" />
            <span>dont {p.taxLabel.toLowerCase()} {tip(p.info?.taxName ?? "Impôt", p.info?.tax)}{p.taxNote && <> · {p.taxNote}</>}</span>
            <Money value={tax.to - tax.from} currency={p.currency} />
          </li>
        )}
        {a.net != null && (
          <li>
            <i className="ana-sw" aria-hidden="true" />
            <span>Net de sortie {tip("Valeur nette de sortie", p.info?.net)}{p.netNote && <> · {p.netNote}</>}</span>
            <Money value={a.net} currency={p.currency} />
          </li>
        )}
        {p.target > 0 && (
          <li>
            <i className="ana-sw ana-seg--rest" aria-hidden="true" />
            <span>
              {a.reached ? "Objectif atteint" : <>Objectif · {pct(Math.round(goalPct!))}</>}
              {p.pace && <> · {p.pace.when} à <Money value={p.pace.monthly} currency={p.currency} />/mois</>}
            </span>
            {p.onGoal ? (
              <button type="button" className="ana-goal" onClick={p.onGoal} aria-label="Modifier l'objectif"><Money value={p.target} currency={p.currency} /></button>
            ) : (
              <Money value={p.target} currency={p.currency} />
            )}
          </li>
        )}
      </ul>
      )}
    </section>
  );
}

/** Ce que dit la barre, pour un lecteur d'écran (montants en clair : la
 *  confidentialité masque déjà les <Money> visibles). */
function summary(p: Props, net: number | null): string {
  const parts = [`Versé net puis ${p.balance >= p.versed ? p.gainLabel.toLowerCase() : "moins-value"}`];
  if (net != null) parts.push("impôt de sortie déduit");
  if (p.target > 0) parts.push("jusqu'à l'objectif");
  return parts.join(", ");
}
