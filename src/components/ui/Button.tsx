import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Glyph, type GlyphName } from "./Glyph";
import "./Button.css";

/**
 * Bouton : reprend les classes globales .btn-primary / .btn-secondary /
 * .btn-ghost / .btn-danger (styles.css) et ajoute la hauteur de la refonte
 * (--control-h, 52 px en `lg`). `on-accent` = le bouton blanc posé sur le bloc
 * d'action violet. Un seul primaire par écran.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "on-accent";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "lg";
  /** Pleine largeur (barre d'action mobile). */
  block?: boolean;
  icon?: GlyphName;
  iconEnd?: GlyphName;
  children: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", block, icon, iconEnd, className, children, type = "button", ...rest },
  ref,
) {
  const cls = [
    variant === "on-accent" ? "ui-btn--on-accent" : `btn-${variant}`,
    "ui-btn",
    size === "lg" && "ui-btn--lg",
    block && "ui-btn--block",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button ref={ref} type={type} className={cls} {...rest}>
      {icon && <Glyph name={icon} size={18} />}
      {children}
      {iconEnd && <Glyph name={iconEnd} size={16} />}
    </button>
  );
});

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: GlyphName;
  /** Obligatoire : une icône seule n'a pas de nom accessible. */
  label: string;
  /** outline : bordure + fond carte ; ghost : rien autour. */
  variant?: "outline" | "ghost";
  /** État basculé (œil de confidentialité) : aria-pressed. */
  pressed?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = "outline", pressed, className, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={["ui-icon-btn", `ui-icon-btn--${variant}`, className].filter(Boolean).join(" ")}
      {...rest}
    >
      <Glyph name={icon} size={20} />
    </button>
  );
});
