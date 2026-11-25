import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import type { Insight, InsightIcon, InsightTone } from "../../utils/alerts";
import { Glyph, type GlyphName } from "./Glyph";
import { RichText } from "./RichText";
import "./InsightItem.css";

/**
 * Un élément « À surveiller » : tuile d'icône de 36 px, titre, texte.
 * Ambre (warn) = une action est attendue ; violet (info) = à savoir ;
 * ok = une échéance atteinte, violette elle aussi (le vert dit la perf).
 * Avec `href`, tout l'élément est un lien (cible tactile pleine largeur).
 */
interface Props {
  tone: InsightTone;
  icon: GlyphName;
  title: ReactNode;
  body?: ReactNode;
  /** Contrôle en pied (« Renseigner »). Ignoré si `href` (lien imbriqué). */
  action?: ReactNode;
  href?: string;
  /** Ouverture de l'élément (lien suivi) : sert à noter l'alerte comme vue. */
  onOpen?: () => void;
}

export function InsightItem({ tone, icon, title, body, action, href, onOpen }: Props) {
  const inRouter = useInRouterContext();
  const content = (
    <>
      <span className={`ui-insight-ic ui-insight-ic--${tone}`} aria-hidden="true">
        <Glyph name={icon} size={18} />
      </span>
      <span className="ui-insight-text">
        <span className="ui-insight-title">{title}</span>
        {body && <span className="ui-insight-body">{body}</span>}
        {!href && action && <span className="ui-insight-action">{action}</span>}
      </span>
      {href && <Glyph name="right" size={16} className="ui-insight-chev" />}
    </>
  );
  if (href) {
    return inRouter ? (
      <Link to={href} className="ui-insight ui-insight--link" onClick={onOpen}>
        {content}
      </Link>
    ) : (
      <a href={href} className="ui-insight ui-insight--link" onClick={onOpen}>
        {content}
      </a>
    );
  }
  return <div className="ui-insight">{content}</div>;
}

const ICON: Record<InsightIcon, GlyphName> = {
  alert: "alert",
  fisc: "fisc",
  clock: "clock",
  layers: "layers",
  check: "checkc",
  pencil: "pencil",
  refresh: "refresh",
  cal: "cal",
};

/** Liste rendue depuis buildInsights() ; vide → `empty`. */
export function InsightList({
  items,
  empty,
  currency,
  onOpen,
}: {
  items: Insight[];
  empty?: ReactNode;
  currency?: string;
  /** Élément ouvert (voir useSeenInsights). */
  onOpen?: (item: Insight) => void;
}) {
  if (items.length === 0) return empty ? <div className="ui-insight-empty">{empty}</div> : null;
  return (
    <ul className="ui-insights">
      {items.map((i) => (
        <li key={i.id}>
          <InsightItem
            tone={i.tone}
            icon={ICON[i.icon]}
            title={<RichText parts={i.title} currency={currency} />}
            body={i.body.length > 0 ? <RichText parts={i.body} currency={currency} /> : undefined}
            href={i.href}
            onOpen={onOpen ? () => onOpen(i) : undefined}
          />
        </li>
      ))}
    </ul>
  );
}
