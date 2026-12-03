import { Link } from "react-router-dom";
import type { Insight } from "../../utils/alerts";
import { Glyph, RichText, Sheet } from "../ui";

/** « N infos à compléter » : une ligne par info, qui ouvre son champ. */
export function TodoSheet({ items, onClose, currency }: { items: NonNullable<Insight["items"]>; onClose: () => void; currency?: string }) {
  return (
    <Sheet open onClose={onClose} title="À compléter">
      <ul className="ui-insights">
        {items.map((x) => (
          <li key={x.id}>
            <Link to={x.href} className="ui-insight ui-insight--link">
              <span className="ui-insight-text">
                <span className="ui-insight-title"><RichText parts={x.title} currency={currency} /></span>
              </span>
              <Glyph name="right" size={16} className="ui-insight-chev" />
            </Link>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
