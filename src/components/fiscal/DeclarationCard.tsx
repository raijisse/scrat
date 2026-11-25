import { Card, CardHeader, Money } from "../ui";
import type { DeclarationModel } from "./fiscalModel";

/** Déclaration de printemps : les cases à reporter, une ligne chacune. */
export function DeclarationCard({ model, currency, className }: { model: DeclarationModel; currency: string; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader title={`Déclaration ${model.year} · revenus ${model.incomeYear}`} />
      <ul className="fisc-decl">
        {model.lines.map((l) => (
          <li key={`${l.box}-${l.who}`} className="fisc-decl-line">
            <span className="fisc-decl-box num">{l.box}</span>
            {l.who && <span className="fisc-decl-who">{l.who}</span>}
            {l.amount != null ? (
              <Money value={l.amount} currency={currency} className="fisc-decl-val" />
            ) : l.text ? (
              <span className="fisc-decl-val u-muted">{l.text}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
