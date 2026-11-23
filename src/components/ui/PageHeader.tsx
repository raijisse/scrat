import { Fragment, type ReactNode } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { Glyph } from "./Glyph";
import "./PageHeader.css";

/**
 * En-tête de page : fil d'Ariane OU micro-label de contexte (date, foyer,
 * nombre de comptes), titre h1 en --fs-6, pastilles, actions à droite alignées
 * sur la ligne de base du titre. Un seul h1 par page.
 *
 * Le fil ne liste que les pages parentes : le titre, juste dessous, dit la
 * page courante. Au téléphone, seul le parent direct reste (« ‹ Bourse »).
 */
export interface Crumb {
  label: ReactNode;
  href?: string;
}

interface Props {
  title: ReactNode;
  /** « MARDI 11 NOVEMBRE 2026 », « FOYER CAMILLE & SAM · 10 COMPTES ». */
  eyebrow?: ReactNode;
  /** Pages parentes, de la plus haute à la plus proche. */
  crumbs?: Crumb[];
  /** Pastilles sous le titre (titulaire, type, « Ouvert le … »). */
  chips?: ReactNode;
  /** Boutons à droite. */
  actions?: ReactNode;
  /** Élément à gauche du titre (tuile d'icône d'une fiche compte). */
  leading?: ReactNode;
}

export function PageHeader({ title, eyebrow, crumbs, chips, actions, leading }: Props) {
  const inRouter = useInRouterContext();
  return (
    <header className="ui-ph">
      <div className="ui-ph-main">
        {leading && <div className="ui-ph-leading">{leading}</div>}
        <div className="ui-ph-text">
          {crumbs && crumbs.length > 0 && (
            <nav className="ui-crumbs" aria-label="Fil d'Ariane">
              <ol>
                {crumbs.map((c, i) => {
                  const parent = i === crumbs.length - 1;
                  // « ‹ » dans le lien du parent : une seule cible au doigt.
                  const label = parent ? <><Glyph name="left" size={16} className="ui-crumbs-back" />{c.label}</> : c.label;
                  return (
                    <Fragment key={i}>
                      {i > 0 && (
                        <li className="ui-crumbs-sep" aria-hidden="true">
                          <Glyph name="right" size={14} />
                        </li>
                      )}
                      <li className={parent ? "ui-crumbs-parent" : undefined}>
                        {c.href ? (
                          inRouter ? <Link to={c.href}>{label}</Link> : <a href={c.href}>{label}</a>
                        ) : (
                          <span>{label}</span>
                        )}
                      </li>
                    </Fragment>
                  );
                })}
              </ol>
            </nav>
          )}
          {eyebrow && <div className="label-micro ui-ph-eyebrow">{eyebrow}</div>}
          <h1 className="ui-ph-title">{title}</h1>
          {chips && <div className="ui-ph-chips">{chips}</div>}
        </div>
      </div>
      {actions && <div className="ui-ph-actions">{actions}</div>}
    </header>
  );
}
