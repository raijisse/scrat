import { forwardRef, useRef, useState, type InputHTMLAttributes } from "react";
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
  /** Le montant peut être négatif (un retrait) : bouton ± dans le champ, le
   *  clavier décimal d'iOS n'ayant pas de touche moins. */
  signed?: boolean;
}

const MINUS = /^\s*[-−]\s*/;

/**
 * Champ de montant. `type="number"` refuse la virgule sur certains navigateurs
 * et n'ouvre pas le bon clavier sur iOS : on prend un champ texte avec
 * inputMode="decimal" et on lit la saisie avec parseAmount (virgule ou point).
 * Sous pointeur tactile, 16 px évite le zoom automatique de Safari et 44 px de
 * haut donne une cible au doigt (cf. AmountInput.css).
 */
export const AmountInput = forwardRef<HTMLInputElement, Props>(function AmountInput(
  { value, onChange, className, enterKeyHint = "done", autoComplete = "off", signed = false, ...rest },
  ref,
) {
  // Un signe seul attend ses chiffres : pas encore une erreur.
  const invalid = value.trim() !== "" && !/^[-−+]$/.test(value.trim()) && !Number.isFinite(parseAmount(value));
  const { masked, setTyped } = usePrivacyMask(value);
  const own = useRef<HTMLInputElement | null>(null);
  const classes = ["amount-input", signed ? "amount-input--signed" : "", masked ? MASKED_CLASS : "", className ?? ""].filter(Boolean).join(" ");
  const change = (raw: string) => {
    setTyped(raw);
    onChange(raw, parseAmount(raw));
  };
  const input = (
    <input
      ref={(el) => {
        own.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      type="text"
      inputMode="decimal"
      enterKeyHint={enterKeyHint}
      autoComplete={autoComplete}
      aria-invalid={invalid || undefined}
      {...rest}
      className={classes}
      value={value}
      onChange={(e) => change(e.target.value)}
    />
  );
  if (!signed) return input;
  const negative = MINUS.test(value);
  // Le champ d'abord : un <label> englobant vise son premier contrôle, il doit
  // viser le champ et non le bouton (placé à gauche par le CSS).
  return (
    <span className="amount-signed">
      {input}
      <button
        type="button"
        className="amount-sign"
        aria-label="Montant négatif"
        aria-pressed={negative}
        tabIndex={-1}
        disabled={rest.disabled || rest.readOnly}
        // Le champ garde le focus : le clavier iOS reste ouvert.
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          // Zéro pré-rempli (« 0,00 ») : le signe seul, les chiffres viendront après.
          const zero = parseAmount(value) === 0;
          change(negative ? (zero ? "" : value.replace(MINUS, "")) : zero || value.trim() === "" ? "-" : `-${value.trimStart()}`);
          const el = own.current;
          el?.focus();
          // Curseur en fin de saisie, même si le champ sélectionne tout au focus.
          requestAnimationFrame(() => el?.setSelectionRange(el.value.length, el.value.length));
        }}
      >
        ±
      </button>
    </span>
  );
});
