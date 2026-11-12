import { useNavigate } from "react-router-dom";
import { AvatarStack, Button, Card } from "../ui";
import { itemsLabel, type PointSummary } from "./homeModel";
import { useIsReader } from "../../utils/access";
import "./PointCta.css";

/**
 * Le rituel mensuel : combien de soldes mettre à jour, combien de temps, et
 * le bouton pour commencer. Remplace l'ancien bandeau « Tu n'as pas fait le
 * point depuis… » ; même compte que le badge de la sidebar (countPointItems).
 */
interface Props {
  summary: PointSummary;
  /** Titulaires (avatars sur l'aplat violet). */
  names: string[];
  today: string;
  phone?: boolean;
}

const NEXT_MONTH = ["février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre", "janvier"];

export function PointCta({ summary: s, names, today, phone }: Props) {
  const navigate = useNavigate();
  const reader = useIsReader();
  const title = `Point de ${s.month}`;
  // Lien de partage : rien à saisir, pas de rituel à proposer.
  if (reader) return null;

  if (s.total === 0) {
    const next = NEXT_MONTH[+today.slice(5, 7) - 1];
    return (
      <Card className="pcta pcta--done">
        <div className="label-micro">Rituel mensuel</div>
        <h2 className="ui-card-title pcta-title">{title} fait</h2>
        <p className="ui-card-sub">Prochain point début {next}.</p>
      </Card>
    );
  }

  const soldes = `${s.total} solde${s.total > 1 ? "s" : ""}`;
  const text = phone ? `${soldes} · environ ${s.minutes} min` : `${soldes} à mettre à jour · environ ${s.minutes} min`;

  return (
    <Card variant="cta" className="pcta">
      <div className="label-micro">Rituel mensuel</div>
      <h2 className="ui-card-title pcta-title">{title}</h2>
      <p className="ui-card-sub">{text}</p>
      <div className="pcta-row">
        <div className="pcta-who">
          {names.length > 0 && <AvatarStack names={names} size={22} ring="accent" />}
          <span>{itemsLabel(s.accounts, s.properties)}</span>
        </div>
        <Button variant="on-accent" iconEnd="arrow" onClick={() => navigate("/point")}>
          Commencer
        </Button>
      </div>
    </Card>
  );
}
