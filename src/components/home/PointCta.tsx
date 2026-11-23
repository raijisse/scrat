import { useNavigate } from "react-router-dom";
import { AvatarStack, Button, Card } from "../ui";
import type { PointSummary } from "./homeModel";
import { useIsReader } from "../../utils/access";
import "./PointCta.css";

/**
 * Le rituel mensuel : combien de relevés faire, et le bouton pour
 * commencer. Remplace l'ancien bandeau « Tu n'as pas fait le
 * point depuis… » ; même compte que le badge de la sidebar (countPointItems).
 */
interface Props {
  summary: PointSummary;
  /** Titulaires (avatars sur l'aplat violet). */
  names: string[];
  today: string;
}

const NEXT_MONTH = ["février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre", "janvier"];

export function PointCta({ summary: s, names, today }: Props) {
  const navigate = useNavigate();
  const reader = useIsReader();
  // L'année avec le mois (dates toujours avec l'année) ; plus d'eyebrow
  // « Rituel mensuel » : le titre dit déjà que c'est le point du mois.
  const title = `Point de ${s.month} ${today.slice(0, 4)}`;
  // Lien de partage : rien à saisir, pas de rituel à proposer.
  if (reader) return null;

  if (s.total === 0) {
    const month = +today.slice(5, 7);
    const next = `${NEXT_MONTH[month - 1]} ${+today.slice(0, 4) + (month === 12 ? 1 : 0)}`;
    return (
      <Card className="pcta pcta--done">
        <h2 className="ui-card-title pcta-title">{title} fait</h2>
        <p className="ui-card-sub">Prochain point début {next}.</p>
      </Card>
    );
  }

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
