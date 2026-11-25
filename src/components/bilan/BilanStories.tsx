import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { IconButton } from "../ui";
import { routeTransition } from "../../motion";
import { EDGE_PX } from "../mobile/gestures";
import "./Bilan.css";

/**
 * Lecteur « stories » du bilan : des cartes plein écran qui se suivent, une
 * barre de progression en haut. Toucher à droite (ou →, ou balayer vers la
 * gauche) avance, à gauche recule ; appuyer longuement met en pause ;
 * balayer vers le bas ou Échap ferme. Les cartes ne posent aucune entrée
 * d'historique : Retour (bouton, geste) ferme le bilan d'un coup.
 *
 * Défilement automatique, comme des stories : une carte reste STORY_MS à
 * l'écran, sauf pression maintenue, onglet caché ou Espace (arrêt). Il
 * s'arrête à la dernière carte. Sous prefers-reduced-motion, rien ne défile
 * seul (la barre ne se remplit pas) : on avance à la main.
 */

/** Temps de lecture d'une carte : ce n'est pas une durée d'animation (cf.
 *  motion.ts), c'est le temps de lire un chiffre et son accroche. */
export const STORY_MS = 7000;
/** En deçà, un appui est un toucher (navigation) ; au-delà, une pause. */
const TAP_MS = 260;
/** Déplacement (px) au-delà duquel un appui devient un geste. */
const MOVE_PX = 10;
const SWIPE_PX = 56;
const CLOSE_PX = 96;

export interface StoryCard {
  key: string;
  /** Nom de la carte pour un lecteur d'écran (« Patrimoine »). */
  label: string;
  /** Contenu, monté à l'arrivée de la carte (ses animations partent alors) ;
   *  `next` : un bouton de la carte peut faire avancer. */
  render: (nav: { next: () => void }) => ReactNode;
  /** Classe de fond (halo placé différemment d'une carte à l'autre). */
  tone?: string;
}

interface Props {
  title: string;
  cards: StoryCard[];
  onClose: () => void;
  /** Index de départ (tests). */
  initial?: number;
}

export function BilanStories({ title, cards, onClose, initial = 0 }: Props) {
  const reduced = useReducedMotion() ?? false;
  const [index, setIndex] = useState(Math.min(initial, Math.max(0, cards.length - 1)));
  const [dir, setDir] = useState(1);
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(typeof document !== "undefined" && document.hidden);
  // Espace : arrêt du défilement automatique (la dernière carte l'arrête aussi).
  const [stopped, setStopped] = useState(false);
  const last = cards.length - 1;
  const card = cards[index];

  const go = useCallback(
    (next: number) => {
      if (next < 0 || next > last) return;
      setDir(next >= index ? 1 : -1);
      setIndex(next);
    },
    [index, last],
  );
  const next = useCallback(() => go(index + 1), [go, index]);
  const prev = useCallback(() => go(index - 1), [go, index]);

  // Le document ne défile pas sous le bilan.
  useEffect(() => {
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case "ArrowRight":
        case "PageDown":
          e.preventDefault();
          next();
          break;
        case "ArrowLeft":
        case "PageUp":
          e.preventDefault();
          prev();
          break;
        case "Home":
          e.preventDefault();
          go(0);
          break;
        case "End":
          e.preventDefault();
          go(last);
          break;
        case " ":
          // Sur un bouton, Espace l'active : on ne vole pas le geste.
          if ((e.target as HTMLElement | null)?.closest?.("button, a")) return;
          e.preventDefault();
          setStopped((m) => !m);
          break;
        case "Escape":
          e.preventDefault();
          onClose();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, go, last, onClose]);

  // Appui : toucher court = navigation par zone, maintenu = pause, glissé =
  // carte suivante / précédente, vers le bas = fermer. La carte suit le doigt.
  const stage = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; t: number; id: number; edge: boolean } | null>(null);
  const setDrag = (dx: number, dy: number) => {
    stage.current?.style.setProperty("--bl-drag-x", `${dx}px`);
    stage.current?.style.setProperty("--bl-drag-y", `${Math.max(0, dy)}px`);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, a, [data-bl-interactive]")) return;
    // Un glissé parti du bord gauche est le retour du système (ou de l'app
    // installée) : il ferme le bilan, il ne recule pas d'une carte.
    press.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, edge: e.clientX <= EDGE_PX };
    setHeld(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId || p.edge) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (Math.abs(dx) > MOVE_PX || Math.abs(dy) > MOVE_PX) {
      stage.current?.setAttribute("data-dragging", "");
      setDrag(Math.abs(dx) > Math.abs(dy) ? dx * 0.35 : 0, Math.abs(dy) > Math.abs(dx) ? dy * 0.5 : 0);
    }
  };
  const release = (e: React.PointerEvent, cancelled = false) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    press.current = null;
    setHeld(false);
    stage.current?.removeAttribute("data-dragging");
    setDrag(0, 0);
    if (cancelled || p.edge) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    const ms = performance.now() - p.t;
    if (dy > CLOSE_PX && dy > Math.abs(dx)) {
      onClose();
    } else if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) next();
      else prev();
    } else if (ms < TAP_MS && Math.abs(dx) < MOVE_PX && Math.abs(dy) < MOVE_PX) {
      const box = stage.current?.getBoundingClientRect();
      const x = box ? (e.clientX - box.left) / box.width : 1;
      if (x < 0.3) prev();
      else next();
    }
  };

  const auto = !reduced && !stopped;
  const paused = held || hidden;
  const style = { "--bl-story": `${STORY_MS}ms` } as CSSProperties;

  const variants = {
    enter: (d: number) => ({ x: d * 40, opacity: 0 }),
    center: { x: 0, opacity: 1 },
    exit: (d: number) => ({ x: d * -40, opacity: 0 }),
  };

  return createPortal(
    <div className="bl-root" style={style}>
      <IconButton icon="left" label="Carte précédente" className="bl-side bl-side--prev" onClick={prev} disabled={index === 0} />
      <section className="bl-stage" ref={stage} aria-roledescription="carrousel" aria-label={title}>
        <div className="bl-chrome">
          <div className="bl-prog" role="progressbar" aria-label="Progression du bilan" aria-valuemin={1} aria-valuemax={cards.length} aria-valuenow={index + 1}>
            {cards.map((c, i) => (
              <i key={c.key} className="bl-prog-seg">
                <b
                  className={[
                    "bl-prog-fill",
                    i < index && "bl-prog-fill--done",
                    i === index && (auto ? "bl-prog-fill--run" : "bl-prog-fill--done"),
                  ].filter(Boolean).join(" ")}
                  style={i === index && auto ? { animationPlayState: paused ? "paused" : "running" } : undefined}
                  onAnimationEnd={i === index && auto ? () => (index < last ? go(index + 1) : setStopped(true)) : undefined}
                />
              </i>
            ))}
          </div>
          <div className="bl-head">
            <span className="label-micro bl-head-title">{title}</span>
            <IconButton icon="x" label="Fermer le bilan" variant="ghost" onClick={onClose} className="bl-close" />
          </div>
        </div>
        <div
          className="bl-viewport"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => release(e)}
          onPointerCancel={(e) => release(e, true)}
        >
          <AnimatePresence initial={false} custom={dir}>
            <motion.div
              key={card.key}
              className={["bl-card", card.tone].filter(Boolean).join(" ")}
              role="group"
              aria-roledescription="carte"
              aria-label={`${card.label}, ${index + 1} sur ${cards.length}`}
              custom={dir}
              variants={variants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={routeTransition}
            >
              {card.render({ next })}
            </motion.div>
          </AnimatePresence>
        </div>
      </section>
      <IconButton icon="right" label="Carte suivante" className="bl-side bl-side--next" onClick={next} disabled={index === last} />
    </div>,
    document.body,
  );
}
