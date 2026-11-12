import { Button, Callout, Card, Glyph, Money } from "../ui";
import { estimateMinutes, type PointStep } from "./pointModel";
import { PointActions, PointTop, StepMark } from "./PointChrome";
import { fmtDate } from "../../utils/format";

interface Props {
  steps: PointStep[];
  eyebrow: string;
  currency: string;
  isFoyer: boolean;
  memberOrder: string[];
  names: (id: string) => string;
  /** Hors ligne, ou lien de partage : la saisie est impossible. */
  offline: boolean;
  /** Lien de partage : lecture seule (au lieu du message « hors ligne »). */
  reader?: boolean;
  onStart: (index?: number) => void;
  onLeave: () => void;
  /** « Tout est à jour » : refaire le point quand même. */
  onRedoAll: () => void;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`;
}

/** Intro du point : le mois, ce qu'il y a à mettre à jour, la durée. */
export function PointIntro({
  steps, eyebrow, currency, isFoyer, memberOrder, names, offline, reader = false, onStart, onLeave, onRedoAll,
}: Props) {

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
            Chaque compte a son relevé ce mois-ci.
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
          Valeur pré-remplie : tape le nouveau solde ou valide. Environ {plural(estimateMinutes(steps.length), "minute", "minutes")}.
        </p>
        {offline && (
          <Callout tone="warn" icon="alert">
            {reader ? "Lien de partage : lecture seule." : "Hors ligne : la saisie reprendra quand le serveur sera joignable."}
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
                      <>{s.loanCrd != null ? "valeur" : "valeur et capital restant dû"}{s.lastDate ? ` · au ${fmtDate(s.lastDate)}` : ""}</>
                    ) : (
                      <>
                        {s.lastDate ? `au ${fmtDate(s.lastDate)}` : "jamais mis à jour"}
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
