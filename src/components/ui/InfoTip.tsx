import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { uiZoom } from "../../utils/appearance";
import { Glyph } from "./Glyph";
import "./InfoTip.css";

/**
 * Une définition derrière une petite icône « i » : au survol (title) sur
 * bureau, au toucher sur mobile (bulle). Elle remplace les phrases d'aide qui
 * expliquaient l'écran à côté de lui : la définition reste à portée, l'écran
 * reste court.
 *
 * La bulle est portée sur <body> en position fixe : les cartes coupent leur
 * débordement (héros, cartes sans marge), une bulle absolue y serait tronquée.
 */
interface Props {
  /** La définition (une ou deux phrases). */
  text: string;
  /** Ce qui est défini (« Versé net ») : nomme le bouton pour un lecteur d'écran. */
  label: string;
  className?: string;
}

const GUTTER = 16;
const GAP = 6;

/**
 * Un libellé suivi de son icône d'info, collés par une espace insécable : dans
 * une tuile étroite, l'icône ne part jamais seule à la ligne.
 */
export function WithInfo({ children, info, label = children }: { children: string; info: string; label?: string }) {
  return (
    <>
      {children}
      {" "}
      <InfoTip label={label} text={info} />
    </>
  );
}

export function InfoTip({ text, label, className }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const id = useId();

  // Placée sous l'icône, centrée, ramenée dans l'écran (marge de 16 px) ;
  // au-dessus si elle sortait par le bas.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const b = btn.current?.getBoundingClientRect();
    const t = tip.current;
    if (!b || !t) return;
    // Calcul en px d'écran, puis converti en px CSS de la bulle : sous la
    // taille d'interface (zoom de <body>), left: 100px s'affiche à 110 px.
    const z = uiZoom();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const w = t.offsetWidth * z;
    const h = t.offsetHeight * z;
    const left = Math.max(GUTTER, Math.min(b.left + b.width / 2 - w / 2, vw - GUTTER - w));
    const below = b.bottom + GAP;
    const top = below + h > window.innerHeight - GUTTER && b.top - GAP - h > GUTTER ? b.top - GAP - h : below;
    setPos({ top: top / z, left: left / z });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (btn.current?.contains(target) || tip.current?.contains(target)) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = (e: MouseEvent) => {
    // Dans une ligne cliquable (carte, lien) : l'icône n'ouvre que sa bulle.
    e.preventDefault();
    e.stopPropagation();
    setOpen((o) => !o);
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={className ? `ui-info ${className}` : "ui-info"}
        aria-label={`${label} : définition`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        title={text}
        onClick={toggle}
      >
        <Glyph name="info" size={14} />
      </button>
      {open &&
        createPortal(
          <span
            ref={tip}
            id={id}
            role="tooltip"
            className="ui-info-tip"
            style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: "hidden" }}
          >
            {text}
          </span>,
          document.body,
        )}
    </>
  );
}
