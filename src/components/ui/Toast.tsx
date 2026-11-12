import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Glyph } from "./Glyph";
import "./Toast.css";

/**
 * Confirmation d'une écriture, avec « Annuler » : ce qu'un bouton a enregistré
 * se voit après le clic et se défait d'un geste (incident du 12/11/2026 : un
 * relevé enregistré sans que rien ne le montre). Un seul toast à la fois ; la
 * région role=status reste montée pour que l'annonce soit lue.
 */

export interface ToastOptions {
  message: ReactNode;
  /** Défait l'écriture annoncée ; rend ce qui a été défait, dit à la place
   *  d'« Annulé ». Absent : pas de bouton « Annuler ». */
  undo?: () => Promise<ReactNode | void>;
  /** Ce qu'on dit d'une annulation refusée (la phrase du serveur, de préférence). */
  undoFailed?: (e: unknown) => ReactNode;
}

interface ToastApi {
  show: (t: ToastOptions) => void;
}

// Sans fournisseur (composant testé seul) : rien ne s'affiche, rien ne casse.
const ToastContext = createContext<ToastApi>({ show: () => {} });

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

/** Le temps de lire et de changer d'avis ; autant pour lire ce qui a été
 *  défait (une petite pastille de 3 s passait inaperçue). */
const SHOWN_MS = 8000;

type Phase = "shown" | "busy" | "undone" | "failed";

function ToastItem({ t, onDone }: { t: ToastOptions; onDone: () => void }) {
  const [phase, setPhase] = useState<Phase>("shown");
  const [said, setSaid] = useState<ReactNode>(null);
  const [held, setHeld] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (held || phase === "busy") return;
    const timer = setTimeout(onDone, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [held, phase, onDone]);

  const cancel = async () => {
    if (!t.undo || busy.current) return;
    busy.current = true;
    setPhase("busy");
    try {
      setSaid((await t.undo()) || "Annulé");
      setPhase("undone");
    } catch (e) {
      setSaid(t.undoFailed ? t.undoFailed(e) : "Annulation impossible.");
      setPhase("failed");
    }
  };

  const text = phase === "undone" || phase === "failed" ? said : t.message;
  return (
    <div
      className="ui-toast"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className={phase === "failed" ? "ui-toast-ic ui-toast-ic--warn" : "ui-toast-ic"} aria-hidden="true">
        <Glyph name={phase === "failed" ? "alert" : "check"} size={16} />
      </span>
      <span className="ui-toast-text">{text}</span>
      {t.undo && (phase === "shown" || phase === "busy") && (
        <button type="button" className="ui-toast-action" onClick={() => void cancel()} disabled={phase === "busy"}>
          Annuler
        </button>
      )}
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ key: number; t: ToastOptions } | null>(null);
  const seq = useRef(0);
  const show = useCallback((t: ToastOptions) => setCurrent({ key: ++seq.current, t }), []);
  const api = useMemo(() => ({ show }), [show]);
  const close = useCallback(() => setCurrent(null), []);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="ui-toast-region" role="status" aria-live="polite">
        {current && <ToastItem key={current.key} t={current.t} onDone={close} />}
      </div>
    </ToastContext.Provider>
  );
}
