import type { HTMLAttributes, ReactNode } from "react";
import { Money } from "../Money";
import { Glyph, type GlyphName } from "./Glyph";
import "./Chip.css";

/**
 * Pastilles d'information. Couleurs par RÔLE : neutral (méta, variation de
 * patrimoine), violet (échéance, plafond, objectif), pos/neg (perf SEULEMENT),
 * warn (une action est attendue).
 */
export type ChipVariant = "neutral" | "violet" | "pos" | "neg" | "warn";

interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: ChipVariant;
  /** Chiffres en Martian Mono. */
  num?: boolean;
  /** sm 22 · md 26 · lg 30 px de haut. */
  size?: "sm" | "md" | "lg";
  icon?: GlyphName;
  children: ReactNode;
}

export function Chip({ variant = "neutral", num, size = "md", icon, className, children, ...rest }: ChipProps) {
  const cls = ["ui-chip", `ui-chip--${variant}`, `ui-chip--${size}`, num && "ui-chip--num", className].filter(Boolean).join(" ");
  return (
    <span className={cls} {...rest}>
      {icon && <Glyph name={icon} size={14} />}
      {children}
    </span>
  );
}

/**
 * Variation de patrimoine : TOUJOURS neutre. Elle mélange versements, comptes
 * ajoutés et valorisation — la colorer en vert ferait passer de l'épargne pour
 * du rendement (règle d'honnêteté n° 1). La décomposition se lit à côté.
 */
export function DeltaChip({ value, currency, size = "lg" }: { value: number; currency?: string; size?: "md" | "lg" }) {
  return (
    <Chip variant="neutral" num size={size} className="ui-delta-chip">
      <Money value={value} currency={currency} signed />
    </Chip>
  );
}

/** Compteur (badge de navigation, nombre de relevés à faire). */
export type BadgeVariant = "accent" | "soft" | "neutral" | "warn" | "on-accent";

export function Badge({ variant = "soft", children, label }: { variant?: BadgeVariant; children: ReactNode; label?: string }) {
  return (
    <span className={`ui-badge ui-badge--${variant}`} aria-label={label}>
      {children}
    </span>
  );
}
