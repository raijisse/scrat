import type { ReactNode } from "react";
import { InfoTip } from "../ui";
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
  info,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  /** Définition derrière une icône « i » après le libellé. */
  info?: string;
  children: ReactNode;
  className?: string;
}) {
  const labelEl = (
    <label className="fld-label" htmlFor={htmlFor}>
      {label}
    </label>
  );
  return (
    <div className={className ? `fld ${className}` : "fld"}>
      {info ? (
        <span className="fld-label-row">
          {labelEl}
          <InfoTip label={typeof label === "string" ? label : "Définition"} text={info} />
        </span>
      ) : (
        labelEl
      )}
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
