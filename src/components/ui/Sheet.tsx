import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./Button";
import { useHistoryLayer } from "./historyLayers";
import "./Sheet.css";

/**
 * Panneau modal unique de la refonte : bottom-sheet sous 600 px, modale
 * centrée au-delà (le basculement est en CSS, aucun matchMedia). Focus piégé,
 * Échap ferme, focus rendu à l'élément d'origine, défilement du fond bloqué,
 * marge de la zone sûre iOS, et le pied remonte au-dessus du clavier virtuel
 * (visualViewport) pour que « Suivant » reste visible pendant la saisie.
 * Ouverte, elle pose une entrée d'historique : Retour (navigateur, glissé,
 * geste du Mac) la ferme comme ✕ au lieu de quitter la page (historyLayers).
 */
interface Props {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Sous-titre sous le titre. */
  description?: ReactNode;
  children: ReactNode;
  /** Barre d'action collée en bas (boutons). */
  footer?: ReactNode;
  /** Largeur de la modale desktop : md 560 px, lg 720 px. */
  size?: "md" | "lg";
  /** Désactive la fermeture par le voile (formulaire en cours). */
  dismissible?: boolean;
  /** La page recule derrière la feuille (geste natif, téléphone) : #root se
   *  réduit légèrement le temps qu'elle est ouverte. */
  recede?: boolean;
}

const TOUCH_QUERY = "(pointer: coarse)";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Sheet({ open, onClose, title, description, children, footer, size = "md", dismissible = true, recede = false }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useHistoryLayer(open, onClose);

  // Focus initial, piège, Échap, restitution, verrou de défilement.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = panel.current!;
    // Le premier champ du contenu, pas le bouton Fermer : sinon l'anneau de
    // focus s'allume sur la croix à chaque ouverture.
    const first =
      node.querySelector<HTMLElement>("[autofocus], [data-autofocus]") ??
      node.querySelector(".ui-sheet-body")?.querySelector<HTMLElement>(FOCUSABLE);
    // Au doigt, jamais une liste déroulante : iOS n'ouvre pas la liste d'un
    // <select> focalisé par programme, le premier tap ne faisait rien.
    const pickerFirst = first instanceof HTMLSelectElement && !!window.matchMedia?.(TOUCH_QUERY).matches;
    (pickerFirst ? node : first ?? node).focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[hidden], [inert]"));
      if (items.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const head = items[0];
      const tail = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === head || document.activeElement === node)) {
        e.preventDefault();
        tail.focus();
      } else if (!e.shiftKey && document.activeElement === tail) {
        e.preventDefault();
        head.focus();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open || !recede) return;
    const root = document.getElementById("root");
    root?.classList.add("is-receded");
    return () => root?.classList.remove("is-receded");
  }, [open, recede]);

  // Clavier virtuel : la hauteur qu'il masque devient un décalage du panneau,
  // et la hauteur visible sa hauteur maximale. iOS fait glisser la vue quand le
  // champ est focalisé encore sous l'écran (la feuille monte) : le clavier ne
  // masque alors plus rien en bas, seule la hauteur visible borne la feuille.
  useEffect(() => {
    if (!open || typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    const node = panel.current!;
    const update = () => {
      const hidden = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
      node.style.setProperty("--sheet-kb", `${Math.round(hidden)}px`);
      node.style.setProperty("--sheet-vh", `${Math.round(vv.height)}px`);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="ui-sheet-root">
      <div className="ui-sheet-scrim" data-testid="sheet-scrim" onClick={dismissible ? onClose : undefined} />
      <div
        ref={panel}
        className={`ui-sheet ui-sheet--${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
      >
        <div className="ui-sheet-grabber" aria-hidden="true" />
        <header className="ui-sheet-head">
          <div className="ui-sheet-head-text">
            <h2 id={titleId} className="ui-sheet-title">
              {title}
            </h2>
            {description && (
              <p id={descId} className="ui-sheet-desc">
                {description}
              </p>
            )}
          </div>
          <IconButton icon="x" label="Fermer" variant="ghost" onClick={onClose} />
        </header>
        <div className="ui-sheet-body">{children}</div>
        {footer && <footer className="ui-sheet-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
