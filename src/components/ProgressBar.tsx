import { useRef, useEffect, useCallback } from "react";
import "./ProgressBar.css";

interface Props {
  value: number;
  color: string;
  showMilestones?: boolean;
}

export function ProgressBar({ value, color, showMilestones = false }: Props) {
  const clamped = Math.min(100, Math.max(0, value));
  const prevValue = useRef(0);
  const fillRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);

  const animate = useCallback(() => {
    const el = fillRef.current;
    if (!el) return;

    // Set to previous width immediately (no transition)
    el.style.transition = "none";
    el.style.width = `${prevValue.current}%`;

    // Force a reflow so the browser registers the starting width
    el.getBoundingClientRect();

    // Now enable transition and animate to the new value
    el.style.transition = "";
    el.style.width = `${clamped}%`;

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
    <div className="progress-bar">
      <div
        ref={fillRef}
        className="progress-bar-fill"
        style={{ width: "0%", backgroundColor: color, "--bar-color": color } as React.CSSProperties}
        onTransitionEnd={handleTransitionEnd}
      />
      {showMilestones && (
        <>
          <div className="progress-tick" style={{ left: "25%" }} />
          <div className="progress-tick" style={{ left: "50%" }} />
          <div className="progress-tick" style={{ left: "75%" }} />
        </>
      )}
      <span className="progress-bar-label">{clamped.toFixed(1)}%</span>
    </div>
  );
}
