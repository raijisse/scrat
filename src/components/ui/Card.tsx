import type { ElementType, HTMLAttributes, ReactNode } from "react";
import { InfoTip } from "./InfoTip";
import "./Card.css";

/**
 * La surface de la refonte : fond carte, rayon --r-surface, ombre à deux
 * couches (bordure en sombre). Les cartes ne portent AUCUNE marge : c'est la
 * grille ou la pile parente qui espace (`.ui-grid`, `.ui-stack`).
 */
export type CardVariant = "default" | "hero" | "cta" | "flush";

interface CardProps extends HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  /** Remplit la hauteur de sa cellule (rangée à hauteurs égales) ; le dernier
   *  enfant `.ui-card-foot` se cale en bas. */
  stretch?: boolean;
  as?: ElementType;
  children?: ReactNode;
}

export function Card({ variant = "default", stretch, as: Tag = "section", className, children, ...rest }: CardProps) {
  const cls = ["ui-card", variant !== "default" && `ui-card--${variant}`, stretch && "ui-card--stretch", className]
    .filter(Boolean)
    .join(" ");
  return (
    <Tag className={cls} {...rest}>
      {children}
    </Tag>
  );
}

interface HeaderProps {
  title: ReactNode;
  sub?: ReactNode;
  /** Lien ou contrôle à droite (Segmented, « Projeter › »). */
  action?: ReactNode;
  /** Niveau du titre dans le plan du document (h2 par défaut). */
  level?: 2 | 3;
  /** Définition derrière une icône « i » après le titre (hors du titre : il garde son nom). */
  info?: string;
  className?: string;
}

export function CardHeader({ title, sub, action, level = 2, info, className }: HeaderProps) {
  const H = level === 2 ? "h2" : "h3";
  const heading = <H className="ui-card-title">{title}</H>;
  return (
    <header className={className ? `ui-card-head ${className}` : "ui-card-head"}>
      <div className="ui-card-head-text">
        {info ? (
          <div className="ui-card-title-row">
            {heading}
            <InfoTip label={typeof title === "string" ? title : "Définition"} text={info} />
          </div>
        ) : (
          heading
        )}
        {sub && <p className="ui-card-sub">{sub}</p>}
      </div>
      {action && <div className="ui-card-action">{action}</div>}
    </header>
  );
}

/** Pied de carte poussé en bas d'une carte étirée. */
export function CardFoot({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className ? `ui-card-foot ${className}` : "ui-card-foot"}>{children}</div>;
}
