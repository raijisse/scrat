import { Link } from "react-router-dom";
import type { Subscription } from "../../types";
import { totals } from "../../utils/subscriptions";
import { Glyph } from "../ui";
import { Money } from "../Money";
import "./SubscriptionsLine.css";

/**
 * Les abonnements sur l'Accueil : une ligne, sous le point du mois. Leur
 * coût seulement (jamais face aux revenus), et le chemin vers leur page ;
 * sans abonnement, de quoi en ajouter.
 */
export function SubscriptionsLine({ subscriptions, currency }: { subscriptions: Subscription[]; currency?: string }) {
  const t = totals(subscriptions);
  return (
    <Link to="/abonnements" className="ui-card home-subs">
      <span className="home-subs-text">
        <span className="home-subs-title">Abonnements</span>
        <span className="home-subs-cost">
          {subscriptions.length > 0 ? (
            <>
              <Money value={t.monthly} currency={currency} /> par mois · <Money value={t.yearly} currency={currency} /> par an
            </>
          ) : (
            "Ajouter"
          )}
        </span>
      </span>
      <Glyph name="right" size={16} />
    </Link>
  );
}
