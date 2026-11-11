import { useRef, useEffect, useCallback } from "react";
import { fmtPct } from "../utils/format";
import "./ProgressBar.css";

interface Props {
  value: number;
  color: string;
  showMilestones?: boolean;
}

/** Révèle la barre de la gauche vers `pct` %. Voir ProgressBar.css pour le
 *  pourquoi du clip-path plutôt que width ou scaleX. */
const clipFor = (pct: number) => `inset(0 ${100 - pct}% 0 0)`;

export function ProgressBar({ value, color, showMilestones = false }: Props) {
  const clamped = Math.min(100, Math.max(0, value));
  const prevValue = useRef(0);
  const fillRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);

  const animate = useCallback(() => {
    const el = fillRef.current;
    if (!el) return;

    // Départ sur la valeur précédente, sans transition.
    el.style.transition = "none";
    el.style.clipPath = clipFor(prevValue.current);

    // Reflow forcé pour que le navigateur enregistre l'état de départ.
    el.getBoundingClientRect();

    // Puis on rend la main à la transition déclarée en CSS.
    el.style.transition = "";
    el.style.clipPath = clipFor(clamped);

    if (clamped !== prevValue.current) {
      el.classList.add("animating");
    }

    prevValue.current = clamped;
  }, [clamped]);

  useEffect(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafRef.current);
  }, [animate]);

  const handleTransitionEnd = useCallback(() => {
    fillRef.current?.classList.remove("animating");
  }, []);

  return (
    // L'étiquette est HORS de la piste : posée dessus, elle recouvrait la fin du
    // remplissage dès ~93 %.
    <div className="progress">
      <div className="progress-bar">
        <div
          ref={fillRef}
          className="progress-bar-fill"
          style={{ clipPath: clipFor(0), backgroundColor: color, "--bar-color": color } as React.CSSProperties}
          onTransitionEnd={handleTransitionEnd}
        />
        {showMilestones && (
          <>
            <div className="progress-tick" style={{ left: "25%" }} />
            <div className="progress-tick" style={{ left: "50%" }} />
            <div className="progress-tick" style={{ left: "75%" }} />
          </>
        )}
      </div>
      <span className="progress-bar-label num">{fmtPct(clamped)}</span>
    </div>
  );
}
