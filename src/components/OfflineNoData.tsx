import { Button, Card, EmptyState } from "./ui";
import "./OfflineNoData.css";

interface Props {
  onRetry: () => void;
}

/** Écran de secours de l'app connectée à un serveur : le serveur ne répond
 *  pas ET aucun instantané n'est en cache (1re ouverture, cache effacé). On
 *  évite un tableau de bord vide trompeur : on explique et on propose de
 *  réessayer. */
export function OfflineNoData({ onRetry }: Props) {
  return (
    <div className="offline-nodata">
      <Card className="offline-nodata-card">
        <EmptyState
          icon="refresh"
          title="Serveur injoignable"
          body="Aucune donnée en cache sur cet appareil. Vérifie ta connexion (et que le serveur Scrat est démarré), puis réessaie."
          action={
            <Button variant="primary" icon="refresh" onClick={onRetry}>
              Réessayer
            </Button>
          }
        />
      </Card>
    </div>
  );
}
