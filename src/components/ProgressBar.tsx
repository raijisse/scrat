import { useRef, useEffect, useCallback } from "react";
import "./ProgressBar.css";

interface Props {
  value: number;
  color: string;
  delay?: number;
}

export function ProgressBar({ value, color, delay = 0 }: Props) {
  const clamped = Math.min(100, Math.max(0, value));
  const prevValue = useRef(0);
  const fillRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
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
    clearTimeout(timerRef.current);
    cancelAnimationFrame(rafRef.current);

    if (delay > 0) {
      // Wait for scroll to finish, then animate
      timerRef.current = setTimeout(() => {
        rafRef.current = requestAnimationFrame(animate);
      }, delay);
    } else {
      rafRef.current = requestAnimationFrame(animate);
    }

    return () => {
      clearTimeout(timerRef.current);
      cancelAnimationFrame(rafRef.current);
    };
  }, [animate, delay]);

  const handleTransitionEnd = () => {
    fillRef.current?.classList.remove("animating");
  };

  return (
    <div className="progress-bar">
      <div
        ref={fillRef}
        className="progress-bar-fill"
        style={{ width: "0%", backgroundColor: color }}
        onTransitionEnd={handleTransitionEnd}
      />
      <span className="progress-bar-label">{clamped.toFixed(1)}%</span>
    </div>
  );
}
