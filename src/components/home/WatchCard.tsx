import { Link } from "react-router-dom";
import type { Insight } from "../../utils/alerts";
import { Card, CardHeader, Glyph, InsightList } from "../ui";
import { fiscalitePath } from "../shell/routes";

/** « Tout voir › » vers une page qui liste tout (Fiscalité & foyer, Objectifs). */
export function SeeAllLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="ui-link">
      {children}
      <Glyph name="right" size={16} />
    </Link>
  );
}

/**
 * « À surveiller » : quelques alertes déterministes (buildInsights), ambre
 * quand une action est attendue. Au plus 4 sur bureau, 3 au téléphone.
 */
export function WatchCard({
  items, currency, phone, className, onOpen,
}: { items: Insight[]; currency: string; phone?: boolean; className?: string; onOpen?: (item: Insight) => void }) {
  const list = (
    <InsightList items={items} currency={currency} empty="Rien à signaler." onOpen={onOpen} />
  );
  if (phone) return <Card className={className ? `home-watch ${className}` : "home-watch"}>{list}</Card>;
  return (
    // Pas de `stretch` (height: 100 %) : dans la pile de droite, la carte
    // grandit par flex sous le bloc du point.
    <Card className={className ? `home-watch ${className}` : "home-watch"}>
      <CardHeader title="À surveiller" action={<SeeAllLink to={fiscalitePath("surveiller")}>Tout voir</SeeAllLink>} />
      {list}
    </Card>
  );
}
