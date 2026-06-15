import { useTour } from "./TourProvider";
import { TOUR_STEPS } from "./tour-steps";
import "./TourPanel.css";

export function TourPanel() {
  const { active, index, next, prev, close } = useTour();
  if (!active) return null;
  const step = TOUR_STEPS[index];
  if (!step) return null;
  const isFirst = index === 0;
  const isLast = index === TOUR_STEPS.length - 1;

  return (
    <div className="tour-panel" role="dialog" aria-live="polite" aria-label="Visite guidée de Scrat">
      <div className="tour-panel-step">{index + 1} / {TOUR_STEPS.length}</div>
      <h3 className="tour-panel-title">{step.title}</h3>
      <p className="tour-panel-text">{step.body}</p>
      <div className="tour-panel-actions">
        <button type="button" className="tour-btn tour-btn-ghost" onClick={close}>Passer</button>
        <div className="tour-panel-nav">
          {!isFirst && <button type="button" className="tour-btn" onClick={prev}>Précédent</button>}
          <button type="button" className="tour-btn tour-btn-primary" onClick={next}>
            {isLast ? "Terminer" : "Suivant"}
          </button>
        </div>
      </div>
    </div>
  );
}
