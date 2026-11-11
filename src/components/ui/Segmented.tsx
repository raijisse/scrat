import { useRef, type KeyboardEvent, type ReactNode } from "react";
import "./Segmented.css";

/**
 * Choix exclusif compact : périodes (« 1M 3M 2026 1A Tout », en mono) ou vues
 * (« Enveloppes | Classes d'actifs », en texte). Sémantique d'onglets
 * (role=tablist) : flèches gauche/droite, Début/Fin, une seule tabulation.
 */
export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** Infobulle (« fenêtre ramenée au début de vos données »). */
  title?: string;
}

interface Props<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Nom du groupe pour un lecteur d'écran : « Période ». */
  label: string;
  /** mono : périodes ; ui : libellés. */
  variant?: "mono" | "ui";
  /** Pleine largeur, options égales (mobile, 36 px de haut). */
  block?: boolean;
  className?: string;
}

export function Segmented<T extends string>({ options, value, onChange, label, variant = "mono", block, className }: Props<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const pos = enabled.indexOf(index);
    let next: number | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = enabled[(pos + 1) % enabled.length];
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(options[next].value);
  }

  const cls = ["ui-seg", `ui-seg--${variant}`, block && "ui-seg--block", className].filter(Boolean).join(" ");
  return (
    <div
      className={cls}
      role="tablist"
      aria-label={label}
      style={block ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            disabled={o.disabled}
            title={o.title}
            className={on ? "ui-seg-opt on" : "ui-seg-opt"}
            onClick={() => !on && onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
