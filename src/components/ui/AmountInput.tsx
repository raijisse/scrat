import { forwardRef, useState, type InputHTMLAttributes } from "react";
import { parseAmount } from "../../utils/parseAmount";
import { usePrivacy } from "../../PrivacyContext";
import "./AmountInput.css";

type NativeProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "inputMode" | "value" | "onChange">;

/** Classe d'un champ de montant masqué (cf. AmountInput.css). */
export const MASKED_CLASS = "amount-input--masked";

/**
 * Mode confidentialité dans un champ de montant : une valeur venue d'ailleurs
 * (pré-remplie : solde, liquidités, total versé) reste masquée ; ce que
 * l'utilisateur tape lui-même s'affiche. Appeler `setTyped` à chaque frappe.
 */
export function usePrivacyMask(value: string): { masked: boolean; setTyped: (raw: string) => void } {
  const { hidden } = usePrivacy();
  const [typed, setTyped] = useState<string | null>(null);
  return { masked: hidden && value.trim() !== "" && value !== typed, setTyped };
}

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
  const { masked, setTyped } = usePrivacyMask(value);
  const classes = ["amount-input", masked ? MASKED_CLASS : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      enterKeyHint={enterKeyHint}
      autoComplete={autoComplete}
      aria-invalid={invalid || undefined}
      {...rest}
      className={classes}
      value={value}
      onChange={(e) => {
        setTyped(e.target.value);
        onChange(e.target.value, parseAmount(e.target.value));
      }}
    />
  );
});
