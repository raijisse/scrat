import "./Avatar.css";

/**
 * Initiale d'un profil. Pas de nouvelle teinte par personne : plein violet
 * pour le premier profil, violet pâle pour le second (la charte n'a qu'un
 * accent). AvatarStack superpose (−7 px, anneau de la surface dessous).
 */
interface Props {
  name: string;
  variant?: "solid" | "soft";
  size?: 22 | 28 | 40;
  /** Le nom est lu (sinon l'avatar est décoratif, le nom étant écrit à côté). */
  labelled?: boolean;
}

export function Avatar({ name, variant = "solid", size = 28, labelled }: Props) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      className={`ui-av ui-av--${variant} ui-av--${size}`}
      aria-hidden={labelled ? undefined : true}
      role={labelled ? "img" : undefined}
      aria-label={labelled ? name : undefined}
    >
      {initial}
    </span>
  );
}

/** Profils superposés ; `ring` = la surface sous la pile (carte, fond doux). */
export function AvatarStack({
  names,
  size = 28,
  ring = "card",
}: {
  names: string[];
  size?: 22 | 28 | 40;
  ring?: "card" | "soft" | "accent";
}) {
  return (
    <span className={`ui-av-stack ui-av-stack--${ring}`} aria-hidden="true">
      {names.map((n, i) => (
        <Avatar key={`${n}-${i}`} name={n} size={size} variant={i % 2 === 0 ? "solid" : "soft"} />
      ))}
    </span>
  );
}
