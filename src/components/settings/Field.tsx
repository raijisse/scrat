import type { ReactNode } from "react";
import "./field.css";

/**
 * Champ de formulaire des écrans Réglages, Foyer fiscal, premier lancement et
 * connexion : libellé, contrôle, aide sous le champ. Les contrôles natifs
 * prennent la classe `fld-input` (40 px, 44 px et 16 px au doigt : pas de zoom
 * Safari). Le kit n'a pas encore de champ texte ; celui-ci en reprend les
 * jetons (rayon --r-control, anneau violet au focus).
 */
export function Field({
  label,
  htmlFor,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `fld ${className}` : "fld"}>
      <label className="fld-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <p className="fld-hint">{hint}</p>}
    </div>
  );
}

/** Case à cocher avec un libellé sur plusieurs lignes. */
export function Check({
  checked,
  onChange,
  children,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="fld-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="fld-check-label">{children}</span>
        {hint && <span className="fld-hint">{hint}</span>}
      </span>
    </label>
  );
}
