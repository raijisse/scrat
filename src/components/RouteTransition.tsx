import { useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { routeDepth, routeTransition } from "../motion";

/**
 * Transition de route : l'écran entre par la droite quand on descend dans la
 * hiérarchie (dashboard → section → compte), par la gauche quand on remonte.
 * Le sens est l'information — il rend la pile de navigation lisible.
 *
 * Pourquoi pas d'AnimatePresence, et donc pas d'animation de SORTIE :
 *
 *   - en `mode="wait"`, l'écran sortant est démonté avant que le nouveau monte.
 *     Il n'y a plus de recouvrement, donc `layoutId` n'a plus rien à mesurer et
 *     l'élément partagé (le titre du compte) ne morphe pas. Or c'est lui qui
 *     porte toute la continuité ;
 *   - en `mode="popLayout"`, l'écran sortant est retiré du flux, à l'intérieur
 *     de `.appshell-content` qui est le conteneur de scroll : la position de
 *     scroll saute pendant la transition.
 *
 * On anime donc l'entrée seule. L'écran sortant disparaît net, ce qui passe
 * inaperçu parce que le regard suit le titre qui se déplace.
 *
 * Pas d'opacité dans l'animation, volontairement : elle s'appliquerait aussi au
 * titre partagé, qui apparaîtrait en fondu au lieu de se déplacer depuis la
 * ligne. Le déplacement porte l'entrée à lui seul.
 */
export function RouteTransition({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const depth = routeDepth(pathname);

  // Lu au rendu, écrit dans l'effet : muter une ref pendant le rendu donnerait
  // une direction fausse au double-rendu de StrictMode.
  const prevDepth = useRef(depth);
  const goingDeeper = depth >= prevDepth.current;
  useEffect(() => {
    prevDepth.current = depth;
  }, [depth]);

  return (
    <motion.div
      key={pathname}
      className="route-transition"
      initial={{ x: goingDeeper ? 16 : -16 }}
      animate={{ x: 0 }}
      transition={routeTransition}
    >
      {children}
    </motion.div>
  );
}
