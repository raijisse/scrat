import { useRef, type KeyboardEvent, type ReactNode } from "react";
import "./Tabs.css";

/**
 * Onglets soulignés, pour changer de SECTION dans une page (Positions ·
 * Opérations · Dividendes). Pour un filtre ou une période, préférer Segmented.
 * role=tablist, flèches et Début/Fin ; `panelId` relie l'onglet à son panneau.
 */
export interface TabItem<T extends string> {
  value: T;
  label: ReactNode;
  /** Compteur à droite du libellé. */
  count?: number;
  disabled?: boolean;
  /** id du panneau contrôlé (aria-controls). */
  panelId?: string;
}

interface Props<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}

export function Tabs<T extends string>({ items, value, onChange, label, className }: Props<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = items.map((t, i) => (t.disabled ? -1 : i)).filter((i) => i >= 0);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const pos = enabled.indexOf(index);
    let next: number | undefined;
    if (e.key === "ArrowRight") next = enabled[(pos + 1) % enabled.length];
    else if (e.key === "ArrowLeft") next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(items[next].value);
  }

  return (
    <div className={className ? `ui-tabs ${className}` : "ui-tabs"} role="tablist" aria-label={label}>
      {items.map((t, i) => {
        const on = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={t.panelId}
            tabIndex={on ? 0 : -1}
            disabled={t.disabled}
            className={on ? "ui-tab on" : "ui-tab"}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
            {t.count != null && <span className="ui-tab-count">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
