import type { KeyboardEvent, ReactNode } from "react";
import "./DataTable.css";

/**
 * Tableau de données (comptes, positions, opérations, impôt de sortie).
 * Chiffres en Martian Mono alignés à droite (`numeric`), en-têtes en
 * micro-label, ligne de total en gras sur un filet fort, lignes cliquables au
 * clavier (Entrée/Espace) quand `onRowClick` est fourni. `table-layout: fixed`
 * dès qu'une largeur est donnée : les colonnes ne dansent pas d'une page à l'autre.
 */
export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T, index: number) => ReactNode;
  /** Chiffres : mono, tabulaires, à droite. */
  numeric?: boolean;
  align?: "left" | "right" | "center";
  /** Largeur CSS (« 31% », « 120px »). */
  width?: string;
  /** Masquée sous 1024 px (md) ou sous 600 px (sm). */
  hideBelow?: "md" | "sm";
  /** Contenu de la ligne de total pour cette colonne. */
  total?: ReactNode;
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  onRowClick?: (row: T) => void;
  /** Nom accessible de la ligne cliquable : « Ouvrir Livret A ». */
  rowLabel?: (row: T) => string;
  /** Ligne mise en avant (compte ouvert, sélection clavier). */
  selectedKey?: string;
  /** Légende pour lecteur d'écran (le titre visible est dans la carte). */
  caption?: string;
  /** Affiche la ligne de total (contenus : Column.total). */
  showTotal?: boolean;
  /** Message quand `rows` est vide. */
  empty?: ReactNode;
  className?: string;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  rowLabel,
  selectedKey,
  caption,
  showTotal,
  empty,
  className,
}: Props<T>) {
  const fixed = columns.some((c) => c.width);
  const cellCls = (c: Column<T>) =>
    [
      c.numeric && "ui-td-num",
      (c.align ?? (c.numeric ? "right" : "left")) !== "left" && `ui-td-${c.align ?? "right"}`,
      c.hideBelow && `ui-hide-${c.hideBelow}`,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  function onKey(e: KeyboardEvent<HTMLTableRowElement>, row: T) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onRowClick?.(row);
    }
  }

  return (
    <div className={className ? `ui-table-wrap ${className}` : "ui-table-wrap"}>
      <table className={fixed ? "ui-table ui-table--fixed" : "ui-table"}>
        {caption && <caption className="sr-only">{caption}</caption>}
        {fixed && (
          <colgroup>
            {columns.map((c) => (
              <col key={c.key} className={c.hideBelow ? `ui-hide-${c.hideBelow}` : undefined} style={c.width ? { width: c.width } : undefined} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cellCls(c)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && empty != null && (
            <tr>
              <td colSpan={columns.length} className="ui-table-empty">
                {empty}
              </td>
            </tr>
          )}
          {rows.map((row, i) => {
            const k = rowKey(row, i);
            const clickable = !!onRowClick;
            return (
              <tr
                key={k}
                className={[clickable && "ui-tr-click", k === selectedKey && "ui-tr-selected"].filter(Boolean).join(" ") || undefined}
                onClick={clickable ? () => onRowClick!(row) : undefined}
                onKeyDown={clickable ? (e) => onKey(e, row) : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable && rowLabel ? rowLabel(row) : undefined}
                aria-current={k === selectedKey ? "true" : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cellCls(c)}>
                    {c.render(row, i)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        {showTotal && (
          <tfoot>
            <tr className="ui-tr-total">
              {columns.map((c) => (
                <td key={c.key} className={cellCls(c)}>
                  {c.total}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Cellule sur deux lignes : valeur, puis sous-texte (établissement, %). */
export function Cell2({ main, sub, strong }: { main: ReactNode; sub?: ReactNode; strong?: boolean }) {
  return (
    <span className={strong ? "ui-cell2 ui-cell2--strong" : "ui-cell2"}>
      <span className="ui-cell2-main">{main}</span>
      {sub != null && <span className="ui-cell2-sub">{sub}</span>}
    </span>
  );
}
