import { Avatar, Button, Callout, Card, Glyph, Money } from "../ui";
import type { ReactNode } from "react";
import { stepsByPerson, type PointStep } from "./pointModel";
import { PointActions, PointTop, StepMark } from "./PointChrome";
import { fmtDate } from "../../utils/format";

interface Props {
  steps: PointStep[];
  eyebrow: string;
  currency: string;
  isFoyer: boolean;
  memberOrder: string[];
  /** Ordre des étapes (foyer : la personne de l'appareil d'abord). */
  stepOrder?: string[];
  /** Lignes ajoutées sous le titre (le bilan de l'année en janvier). */
  lines?: ReactNode;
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

/** Foyer : combien de relevés chacun, la personne de l'appareil d'abord (C2). */
function PersonSplit({ steps, order, memberOrder, names }: { steps: PointStep[]; order: string[]; memberOrder: string[]; names: (id: string) => string }) {
  const split = stepsByPerson(steps, order);
  if (split.length < 2) return null;
  return (
    <p className="pt-intro-split" aria-label={split.map((x) => `${names(x.profileId)} ${x.count}`).join(", ")}>
      {split.map((x, i) => (
        <span key={x.profileId} className="pt-intro-person">
          {i > 0 && <span className="pt-intro-sep" aria-hidden="true">·</span>}
          <Avatar name={names(x.profileId)} size={22} variant={memberOrder.indexOf(x.profileId) <= 0 ? "solid" : "soft"} />
          {names(x.profileId)} <span className="num">{x.count}</span>
        </span>
      ))}
    </p>
  );
}

/** Intro du point : le mois, ce qu'il y a à mettre à jour, la durée. */
export function PointIntro({
  steps, eyebrow, currency, isFoyer, memberOrder, stepOrder = memberOrder, names, offline, reader = false, onStart, onLeave, onRedoAll, lines,
}: Props) {

  // Un relevé par compte : « Sans mouvement » en réunit plusieurs en une étape.
  const count = steps.reduce((t, s) => t + (s.kind === "quiet" ? s.lines.length : 1), 0);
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
          <div className="pt-intro-lines">{lines}</div>
        </div>
        <PointActions>
          <Button variant="secondary" size="lg" onClick={onRedoAll} disabled={offline}>
            Refaire le point
          </Button>
          {/* Quitter ramène d'où l'on vient, pas forcément à l'accueil. */}
          <Button variant="primary" size="lg" onClick={onLeave}>
            Fermer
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
        <h2 className="pt-h1">{plural(count, "relevé à faire", "relevés à faire")}</h2>
        {/* Lignes sous le titre, une par sujet : la répartition du foyer, le
            bilan de l'année écoulée (janvier). */}
        <div className="pt-intro-lines">
          {isFoyer && <PersonSplit steps={steps} order={stepOrder} memberOrder={memberOrder} names={names} />}
          {lines}
        </div>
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
                    {s.kind === "quiet" ? (
                      <>
                        {s.lines.map((l) => l.label).join(" · ")}
                        {" · "}
                        <Money value={s.value} decimals={2} currency={currency} />
                      </>
                    ) : s.kind === "property" ? (
                      <>{s.lastDate ? `au ${fmtDate(s.lastDate)}` : "jamais mis à jour"}</>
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
