import { Money } from "../Money";
import type { RichText as RichParts } from "../../utils/richText";
import "./RichText.css";

/**
 * Rend une phrase générée (récit, « À surveiller ») dont les montants sont des
 * parts { money } : chacun passe par <Money>, donc par le mode confidentialité.
 */
export function RichText({ parts, currency }: { parts: RichParts; currency?: string }) {
  return (
    <>
      {parts.map((p, i) =>
        typeof p === "string" ? (
          p
        ) : (
          <Money
            key={i}
            value={p.money}
            currency={p.currency ?? currency}
            signed={p.signed}
            decimals={p.decimals}
            tone={p.tone}
            compact={p.compact}
            className="ui-rich-num"
          />
        ),
      )}
    </>
  );
}

/**
 * La phrase récit (greffe « Rituel ») : « En octobre, ton patrimoine a pris
 * +1 088 € : 927 € épargnés et 161 € d'effet marché. » Texte en Instrument
 * Sans 500, chiffres en mono à 0,86 em. `lg` = phrase-titre du récap (28 px).
 */
export function Narrative({
  parts,
  size = "md",
  as: Tag = "p",
  currency,
  className,
}: {
  parts: RichParts;
  size?: "md" | "lg";
  as?: "p" | "h2" | "div";
  currency?: string;
  className?: string;
}) {
  return (
    <Tag className={["ui-narrative", `ui-narrative--${size}`, className].filter(Boolean).join(" ")}>
      <RichText parts={parts} currency={currency} />
    </Tag>
  );
}
