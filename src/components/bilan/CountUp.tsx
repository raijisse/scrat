import { useEffect, useState } from "react";
import { animate, useReducedMotion } from "framer-motion";
import { Money, type MoneySize, type MoneyTone } from "../Money";
import { EASE, ROUTE_MS } from "../../motion";
import { usePrivacy } from "../../PrivacyContext";

/** Le chiffre fort d'une carte monte jusqu'à sa valeur : deux durées de
 *  route, la courbe de l'app. Rien sous prefers-reduced-motion. */
const COUNT_S = (2 * ROUTE_MS) / 1000;

/** Un montant qui se compte à l'arrivée de la carte. Le formatage et la
 *  confidentialité restent ceux de <Money>. */
export function CountUp({
  value, currency, size, tone, signed, delay = 0, className,
}: {
  value: number;
  currency: string;
  size?: MoneySize;
  tone?: MoneyTone;
  signed?: boolean;
  /** Secondes. */
  delay?: number;
  className?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  const { hidden } = usePrivacy();
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return;
    }
    const controls = animate(0, value, { duration: COUNT_S, ease: EASE, delay, onUpdate: setShown });
    return () => controls.stop();
  }, [value, reduced, delay]);
  // Le signe et la couleur sont ceux de la valeur finale, dès le départ ;
  // masqués, ils trahiraient le signe (comme <Money tone="auto">).
  const t = tone !== "auto" ? tone : hidden ? "neutral" : Math.round(value) > 0 ? "pos" : Math.round(value) < 0 ? "neg" : "neutral";
  return (
    <span className={className}>
      <span className="sr-only">
        <Money value={value} currency={currency} signed={signed && value > 0} />
      </span>
      <span aria-hidden="true">
        <Money value={shown} currency={currency} size={size} tone={t} signed={signed && value > 0} />
      </span>
    </span>
  );
}

/** Un entier compté (mois relevés, plafonds atteints). */
export function CountInt({ value, delay = 0, className }: { value: number; delay?: number; className?: string }) {
  const reduced = useReducedMotion() ?? false;
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return;
    }
    const controls = animate(0, value, { duration: COUNT_S, ease: EASE, delay, onUpdate: (v) => setShown(Math.round(v)) });
    return () => controls.stop();
  }, [value, reduced, delay]);
  return <span className={["num", className].filter(Boolean).join(" ")}>{shown}</span>;
}
