import { useNavigate } from "react-router-dom";
import { AvatarStack, Button, Card } from "../ui";
import type { PointSummary } from "./homeModel";
import { useIsReader } from "../../utils/access";
import "./PointCta.css";

/**
 * Le rituel mensuel : combien de relevés faire, et le bouton pour
 * commencer. Remplace l'ancien bandeau « Tu n'as pas fait le
 * point depuis… » ; même compte que le badge de la sidebar (countPointItems).
 * Point fait : rien à faire, donc pas de carte.
 */
interface Props {
  summary: PointSummary;
  /** Titulaires (avatars sur l'aplat violet). */
  names: string[];
  today: string;
}

export function PointCta({ summary: s, names, today }: Props) {
  const navigate = useNavigate();
  const reader = useIsReader();
  // L'année avec le mois (dates toujours avec l'année) ; plus d'eyebrow
  // « Rituel mensuel » : le titre dit déjà que c'est le point du mois.
  const title = `Point de ${s.month} ${today.slice(0, 4)}`;
  // Lien de partage : rien à saisir ; point fait : rien à faire.
  if (reader || s.total === 0) return null;

  // « relevés » : un bien en fait partie, ce n'est pas un solde (audit S2).
  const text = `${s.total} relevé${s.total > 1 ? "s" : ""} à faire`;

  return (
    <Card variant="cta" className="pcta">
      <h2 className="ui-card-title pcta-title">{title}</h2>
      <p className="ui-card-sub">{text}</p>
      <div className="pcta-row">
        <div className="pcta-who">
          {names.length > 0 && <AvatarStack names={names} size={22} ring="accent" />}
        </div>
        <Button variant="on-accent" iconEnd="arrow" onClick={() => navigate("/point")}>
          Commencer
        </Button>
      </div>
    </Card>
  );
}
