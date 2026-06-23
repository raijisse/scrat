import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useLocation, useOutlet } from "react-router-dom";
import "./PageTransition.css";

/** Transitions de page mobiles : cross-fade entre onglets, slide horizontal
 *  pour les pages détail (/comptes/:id). Respecte prefers-reduced-motion.
 *  Enveloppe useOutlet() pour qu'AnimatePresence anime correctement l'exit. */
export function PageTransition() {
  const location = useLocation();
  const outlet = useOutlet();
  const reduce = useReducedMotion();
  const isDetail = location.pathname.startsWith("/comptes/");

  if (reduce) {
    return <div className="mobile-page">{outlet}</div>;
  }

  const variants = isDetail
    ? { initial: { x: "100%" }, animate: { x: 0 }, exit: { x: "100%" } }
    : { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={location.pathname}
        className="mobile-page"
        initial={variants.initial}
        animate={variants.animate}
        exit={variants.exit}
        transition={{ type: "spring", stiffness: 380, damping: 34 }}
      >
        {outlet}
      </motion.div>
    </AnimatePresence>
  );
}
