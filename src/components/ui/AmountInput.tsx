import { forwardRef, type InputHTMLAttributes } from "react";
import { parseAmount } from "../../utils/parseAmount";
import "./AmountInput.css";

type NativeProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "inputMode" | "value" | "onChange">;

interface Props extends NativeProps {
  /** Texte tel que saisi : on ne reformate pas sous les doigts de l'utilisateur. */
  value: string;
  /** `parsed` vaut NaN tant que la saisie n'est pas un montant. */
  onChange: (raw: string, parsed: number) => void;
}

/**
 * Champ de montant. `type="number"` refuse la virgule sur certains navigateurs
 * et n'ouvre pas le bon clavier sur iOS : on prend un champ texte avec
 * inputMode="decimal" et on lit la saisie avec parseAmount (virgule ou point).
 * Sous pointeur tactile, 16 px évite le zoom automatique de Safari et 44 px de
 * haut donne une cible au doigt (cf. AmountInput.css).
 */
export const AmountInput = forwardRef<HTMLInputElement, Props>(function AmountInput(
  { value, onChange, className, enterKeyHint = "done", autoComplete = "off", ...rest },
  ref,
) {
  const invalid = value.trim() !== "" && !Number.isFinite(parseAmount(value));
  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      enterKeyHint={enterKeyHint}
      autoComplete={autoComplete}
      aria-invalid={invalid || undefined}
      {...rest}
      className={className ? `amount-input ${className}` : "amount-input"}
      value={value}
      onChange={(e) => onChange(e.target.value, parseAmount(e.target.value))}
    />
  );
});
