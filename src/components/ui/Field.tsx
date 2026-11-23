import { Children, cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { InfoTip } from "./InfoTip";
import "./Field.css";

/**
 * Le champ unique de l'app : libellé, contrôle, indice, erreur. Le contrôle
 * natif (input, select, textarea) ou AmountInput prend la classe `ui-input` :
 * 40 px à la souris, 44 px et 16 px au doigt (Safari iOS zoome en dessous),
 * anneau violet au focus, rouge quand il est invalide.
 *
 * Sans `htmlFor`, Field pose un id sur son enfant (le contrôle). Avec un
 * `htmlFor` qui n'est pas l'id de l'enfant (montant et sa devise dans un
 * <span>), l'enfant est rendu tel quel et le libellé vise l'id donné.
 */
interface Props {
  label: ReactNode;
  children: ReactNode;
  /** id du contrôle ; à défaut, celui de l'enfant ou un id généré. */
  htmlFor?: string;
  /** Sous le champ, en gris ; décrit le champ (aria-describedby). */
  hint?: ReactNode;
  /** Sous le champ, en rouge ; rend le champ invalide. */
  error?: ReactNode;
  /** Définition derrière une icône « i » après le libellé. */
  info?: string;
  className?: string;
}

type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: unknown };

export function Field({ label, children, htmlFor, hint, error, info, className }: Props) {
  const auto = useId();
  const only = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<ControlProps>) : null;
  const ownId = only?.props.id;
  const controlId = htmlFor ?? ownId ?? auto;
  // L'enfant est le contrôle quand rien d'autre n'est visé.
  const wire = only && (!htmlFor || ownId === htmlFor);
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [only?.props["aria-describedby"], hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control = wire
    ? cloneElement(only, {
        id: controlId,
        "aria-describedby": describedBy,
        ...(error && only.props["aria-invalid"] == null ? { "aria-invalid": true } : {}),
      })
    : children;

  const labelEl = (
    <label className="ui-field-label" htmlFor={controlId}>
      {label}
    </label>
  );
  return (
    <div className={className ? `ui-field ${className}` : "ui-field"}>
      {info ? (
        <span className="ui-field-label-row">
          {labelEl}
          <InfoTip label={typeof label === "string" ? label : "Définition"} text={info} />
        </span>
      ) : (
        labelEl
      )}
      {control}
      {hint && (
        <p id={hintId} className="ui-field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="ui-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Case à cocher, libellé sur une ou plusieurs lignes, indice dessous. */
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
    <label className="ui-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="ui-check-label">{children}</span>
        {hint && <span className="ui-field-hint">{hint}</span>}
      </span>
    </label>
  );
}
