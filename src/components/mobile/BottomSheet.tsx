import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useHistoryLayer } from "../ui/historyLayers";
import "./BottomSheet.css";

interface Props {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label?: string;
}

/** Feuille montant du bas (iOS) : fond assombri (tap = fermer), poignée,
 *  et glissé vers le bas (drag) au-delà d'un seuil = fermer. framer-motion.
 *  Rendue via un portail sur document.body pour que le `position: fixed`
 *  s'ancre toujours à l'écran (immunisé contre un ancêtre transformé/filtré).
 *  Ouverte, elle pose une entrée d'historique : Retour la ferme (historyLayers). */
export function BottomSheet({ open, onClose, children, label }: Props) {
  const reduce = useReducedMotion();
  useHistoryLayer(open, onClose);
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="sheet-backdrop"
            data-testid="sheet-backdrop"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />
          <motion.div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            initial={reduce ? false : { y: "100%" }}
            animate={{ y: 0 }}
            exit={reduce ? {} : { y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
            drag={reduce ? false : "y"}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_e, info) => { if (info.offset.y > 100) onClose(); }}
          >
            <div className="sheet-handle" aria-hidden="true" />
            <div className="sheet-content">{children}</div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}
