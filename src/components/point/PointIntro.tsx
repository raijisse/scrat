import { Button, Callout, Card, Glyph, Money } from "../ui";
import { estimateMinutes, type PointStep } from "./pointModel";
import { PointActions, PointTop, StepMark } from "./PointChrome";
import { shortDate } from "./PointStepForms";

interface Props {
  steps: PointStep[];
  eyebrow: string;
  lastPoint: string | null;
  today: string;
  currency: string;
  isFoyer: boolean;
  memberOrder: string[];
  names: (id: string) => string;
  /** Hors ligne : la saisie est impossible. */
  offline: boolean;
  onStart: (index?: number) => void;
  onLeave: () => void;
  /** « Tout est à jour » : refaire le point quand même. */
  onRedoAll: () => void;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`;
}

/** Intro du point : le mois, ce qu'il y a à mettre à jour, la durée, le dernier point. */
export function PointIntro({
  steps, eyebrow, lastPoint, today, currency, isFoyer, memberOrder, names, offline, onStart, onLeave, onRedoAll,
}: Props) {
  const accounts = steps.filter((s) => s.kind !== "property").length;
  const properties = steps.length - accounts;
  const what = [accounts > 0 && plural(accounts, "compte", "comptes"), properties > 0 && plural(properties, "bien", "biens")]
    .filter(Boolean)
    .join(" et ");
  // « 3 oct. » finit déjà par un point : pas de second.
  const last = lastPoint ? ` Dernier point le ${shortDate(lastPoint, today)}`.replace(/\.?$/, ".") : "";

  if (steps.length === 0) {
    return (
      <>
        <PointTop title="Faire le point" onClose={onLeave} />
        <div className="pt-body">
          <div className="pt-done-ic" aria-hidden="true">
            <Glyph name="check" size={30} />
          </div>
          <div className="label-micro pt-eyebrow">{eyebrow}</div>
          <h2 className="pt-h1">Tout est à jour</h2>
          <p className="pt-lead">
            Chaque compte et chaque bien a déjà son relevé ce mois-ci.{last} Prochain point le mois prochain.
          </p>
        </div>
        <PointActions>
          <Button variant="secondary" size="lg" onClick={onRedoAll} disabled={offline}>
            Refaire le point
          </Button>
          <Button variant="primary" size="lg" onClick={onLeave}>
            Retour à l'accueil
          </Button>
        </PointActions>
      </>
    );
  }

  return (
    <>
      <PointTop
        title="Faire le point"
        onClose={onLeave}
        action={
          <button type="button" className="pt-link" onClick={onLeave}>
            Plus tard
          </button>
        }
      />
      <div className="pt-body">
        <div className="label-micro pt-eyebrow">{eyebrow}</div>
        <h2 className="pt-h1">{plural(steps.length, "solde à mettre à jour", "soldes à mettre à jour")}</h2>
        <p className="pt-lead">
          {steps.length > 1 ? `${what[0].toUpperCase() + what.slice(1)}, un par écran, valeur` : "Valeur"} pré-remplie : tape
          le nouveau solde ou valide tel quel. Environ {plural(estimateMinutes(steps.length), "minute", "minutes")}.{last}
        </p>
        {offline && (
          <Callout tone="warn" icon="alert">
            Hors ligne : la saisie reprendra quand le serveur sera joignable.
          </Callout>
        )}
        <Card className="pt-list" as="ul">
          {steps.map((s, i) => (
            <li key={s.key}>
              <button type="button" className="pt-item" onClick={() => onStart(i)} disabled={offline}>
                <StepMark step={s} names={names} memberOrder={memberOrder} isFoyer={isFoyer} size={28} />
                <span className="pt-item-text">
                  <span className="pt-item-label">{s.label}</span>
                  <span className="pt-item-sub">
                    {s.kind === "property" ? (
                      <>valeur et capital restant dû{s.lastDate ? ` · au ${shortDate(s.lastDate, today)}` : ""}</>
                    ) : (
                      <>
                        {s.lastDate ? `au ${shortDate(s.lastDate, today)}` : "jamais mis à jour"}
                        {" · "}
                        <Money value={s.value} decimals={2} currency={currency} />
                      </>
                    )}
                  </span>
                </span>
                <Glyph name="right" size={16} className="pt-item-chev" />
              </button>
            </li>
          ))}
        </Card>
      </div>
      <PointActions>
        <Button variant="primary" size="lg" block iconEnd="arrow" onClick={() => onStart(0)} disabled={offline}>
          Commencer
        </Button>
      </PointActions>
    </>
  );
}
