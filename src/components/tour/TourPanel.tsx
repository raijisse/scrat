import { Button } from "../ui";
import { useTour } from "./TourProvider";
import { TOUR_STEPS } from "./tour-steps";
import "./TourPanel.css";

/** Panneau flottant de la visite : progression, texte, Passer / Précédent / Suivant. */
export function TourPanel() {
  const { active, index, next, prev, close } = useTour();
  if (!active) return null;
  const step = TOUR_STEPS[index];
  if (!step) return null;
  const isFirst = index === 0;
  const isLast = index === TOUR_STEPS.length - 1;

  return (
    <div className="tour-panel" role="dialog" aria-live="polite" aria-label="Visite guidée de Scrat">
      <div className="tour-panel-top">
        <span className="tour-panel-progress" aria-hidden="true">
          {TOUR_STEPS.map((s, i) => (
            <i key={s.key} className={i < index ? "done" : i === index ? "on" : undefined} />
          ))}
        </span>
        <span className="tour-panel-step">{index + 1} / {TOUR_STEPS.length}</span>
      </div>
      <h3 className="tour-panel-title">{step.title}</h3>
      <p className="tour-panel-text">{step.body}</p>
      <div className="tour-panel-actions">
        <Button variant="ghost" className="tour-skip" onClick={close}>Passer</Button>
        <div className="tour-panel-nav">
          {!isFirst && <Button variant="secondary" onClick={prev}>Précédent</Button>}
          <Button variant="primary" onClick={next}>{isLast ? "Terminer" : "Suivant"}</Button>
        </div>
      </div>
    </div>
  );
}
