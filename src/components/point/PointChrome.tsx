import { useEffect, useRef, type ReactNode } from "react";
import { Avatar, Glyph, IconButton, type GlyphName } from "../ui";
import type { PointStep } from "./pointModel";

/** Plein écran (téléphone) : la confirmation d'écriture passe sous la barre du
 *  haut, pour laisser Fermer et « Plus tard » à portée. */
function placeToast(node: HTMLElement) {
  const style = document.documentElement.style;
  const panel = node.querySelector(".pt-panel")?.getBoundingClientRect();
  const header = node.querySelector(".pt-top")?.getBoundingClientRect();
  if (panel && header && panel.top <= 0.5 && panel.width > 0) style.setProperty("--toast-top", `${Math.round(header.bottom) + 6}px`);
  else style.removeProperty("--toast-top");
}

/** Cadre du point : plein écran au téléphone, panneau centré de 560 px au-delà.
 *  La hauteur masquée par le clavier virtuel devient --pt-kb : la barre
 *  d'action reste visible au-dessus pendant la saisie. */
export function PointFrame({ children, label }: { children: ReactNode; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const node = root.current;
    if (!vv || !node) return;
    const update = () => {
      const hidden = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
      node.style.setProperty("--pt-kb", `${Math.round(hidden)}px`);
      placeToast(node);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  // La barre du haut change d'une phase à l'autre (intro, étape, récap).
  useEffect(() => {
    if (root.current) placeToast(root.current);
  });
  useEffect(() => () => void document.documentElement.style.removeProperty("--toast-top"), []);
  return (
    <div ref={root} className="pt-root">
      <section className="pt-panel" aria-label={label}>
        {children}
      </section>
    </div>
  );
}

/** Barre du haut : fermer à gauche, titre, action texte à droite. */
export function PointTop({
  title,
  onClose,
  closeLabel = "Quitter le point",
  action,
}: {
  title: ReactNode;
  onClose: () => void;
  closeLabel?: string;
  action?: ReactNode;
}) {
  return (
    <header className="pt-top">
      <IconButton icon="x" label={closeLabel} variant="ghost" onClick={onClose} />
      <h1 className="pt-top-title">{title}</h1>
      <div className="pt-top-action">{action}</div>
    </header>
  );
}

export type StepState = "done" | "skipped" | "current" | "todo";

/** Un segment par étape : fait = violet, courant = violet atténué, à venir = filet. */
export function PointProgress({ states }: { states: StepState[] }) {
  const done = states.filter((s) => s === "done" || s === "skipped").length;
  return (
    <div
      className="pt-prog"
      role="progressbar"
      aria-label="Progression du point"
      aria-valuemin={0}
      aria-valuemax={states.length}
      aria-valuenow={done}
    >
      {states.map((s, i) => (
        <i key={i} className={`pt-prog-seg pt-prog-seg--${s}`} />
      ))}
    </div>
  );
}

/** Barre d'action collée en bas (au-dessus du clavier au téléphone). */
export function PointActions({ children }: { children: ReactNode }) {
  return <div className="pt-actions">{children}</div>;
}

const KIND_GLYPH: Record<string, GlyphName> = {
  livrets: "layers",
  placements: "trend",
  crypto: "btc",
  autres: "coin",
  portfolio: "trend",
  property: "house",
};

export function stepGlyph(step: PointStep): GlyphName {
  if (step.kind === "property") return "house";
  if (step.kind === "portfolio") return step.envelope === "other" ? "btc" : "trend";
  if (step.envelope === "assurance_vie") return "shield";
  if (step.envelope === "per") return "sunset";
  return KIND_GLYPH[step.valuation] ?? "coin";
}

/** Pastille du ou des propriétaires (foyer) ; sinon la tuile de l'enveloppe. */
export function StepMark({
  step,
  names,
  memberOrder,
  isFoyer,
  size = 40,
}: {
  step: PointStep;
  names: (id: string) => string;
  memberOrder: string[];
  isFoyer: boolean;
  size?: 28 | 40;
}) {
  if (!isFoyer) {
    return (
      <span className={`pt-tile pt-tile--${size}`} aria-hidden="true">
        <Glyph name={stepGlyph(step)} size={size === 40 ? 20 : 16} />
      </span>
    );
  }
  return (
    <span className="pt-owners" aria-hidden="true">
      {step.owners.map((o) => (
        <Avatar key={o} name={names(o)} size={size} variant={memberOrder.indexOf(o) <= 0 ? "solid" : "soft"} />
      ))}
    </span>
  );
}
