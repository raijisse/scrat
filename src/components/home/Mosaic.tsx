import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { fmtDate } from "../../utils/format";
import { Sheet } from "../ui";
import type { Group, PatrimoineLine } from "../patrimoine/patrimoineModel";
import { accountPath, propertyPath } from "../shell/routes";
import { useMoney } from "../../utils/money";
import { squarify, type Rect } from "../../utils/treemap";
import { Money } from "../Money";
import { uiZoom } from "../../utils/appearance";
import "./Mosaic.css";

/**
 * La mosaïque de l'accueil : tout le patrimoine d'un coup d'œil, une tuile
 * par compte ou par bien, d'aire proportionnelle à sa valeur nette, regroupées
 * comme sur la page Patrimoine (buildPatrimoine). Toucher une tuile ouvre sa
 * fiche. Les teintes suivent la séquentielle violette, du plus foncé
 * (immobilier) au plus clair.
 */
interface Props {
  groups: Group[];
  total: number;
  currency?: string;
  /** Initiale d'un titulaire (vue foyer) ; null hors foyer. */
  initialOf: ((profileId: string) => string) | null;
  phone?: boolean;
}

const SEQ: Record<string, number> = { immo: 1, livrets: 2, bourse: 3, av: 4, retraite: 5, crypto: 6 };
const FALLBACK_WIDTH = 640; // jsdom, premier rendu
/** Sous cette largeur, l'en-tête d'un groupe passe dans la légende du dessous. */
const HEAD_MIN_W = 120;

const lineHref = (l: PatrimoineLine) => (l.kind === "account" ? accountPath(l.id) : propertyPath(l.id));
const lineLabel = (l: PatrimoineLine) => (l.kind === "account" ? l.account.label : l.label);
const pct = (share: number) => `${share.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

export function Mosaic({ groups, total, currency, initialOf, phone }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState<{ line: PatrimoineLine; group: Group } | null>(null);
  const money = useMoney();

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    // getBoundingClientRect rend la largeur à l'écran : sous le zoom de la
    // taille d'interface (Réglages), les tuiles, posées en px CSS, n'en
    // couvraient que 92 % (« Compact ») — un vide à droite.
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width / uiZoom()) || FALLBACK_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const w = width || FALLBACK_WIDTH;
  const h = phone ? 300 : 232;
  const shown = useMemo(() => groups.filter((g) => g.total > 0), [groups]);

  const layout = useMemo(() => {
    const frame: Rect = { x: 0, y: 0, w, h };
    const gTiles = squarify(shown.map((g) => ({ id: g.key, value: g.total })), frame);
    return gTiles.map((gt) => {
      const g = shown.find((x) => x.key === gt.id)!;
      const tiles = squarify(g.lines.map((l) => ({ id: l.id, value: l.balance })), gt);
      return { g, rect: gt, tiles: tiles.map((t) => ({ ...t, line: g.lines.find((l) => l.id === t.id)! })) };
    });
  }, [shown, w, h]);

  if (!shown.length || total <= 0) return null;
  const heads = phone ? [] : layout.filter((l) => l.rect.w >= HEAD_MIN_W);
  const feet = phone ? layout : layout.filter((l) => l.rect.w < HEAD_MIN_W);

  const owners = (l: PatrimoineLine) => {
    if (!initialOf) return "";
    const ids = l.kind === "account" ? [l.ownerId] : l.holders.map((x) => x.profileId);
    return [...new Set(ids.map(initialOf).filter(Boolean))].join("·");
  };

  return (
    <section className={phone ? "mz mz--phone" : "mz"} aria-label="Répartition du patrimoine">
      {heads.length > 0 && (
        <div className="mz-heads" aria-hidden="true">
          {heads.map(({ g, rect }) => {
            const right = rect.x + rect.w > w - 1 && rect.x > 0;
            return (
              <div key={g.key} className={right ? "mz-head mz-head--r" : "mz-head"} style={right ? { right: 0 } : { left: rect.x }}>
                <b>{g.short}</b>
                <span><Money value={g.total} currency={currency} /> · <span className="num">{pct(g.share)}</span></span>
              </div>
            );
          })}
        </div>
      )}
      <div ref={wrap} className="mz-map" style={{ height: h }}>
        {layout.flatMap(({ g, tiles }) =>
          tiles.map(({ line, x, y, w: tw, h: th }) => {
            const who = owners(line);
            const roomy = th >= 46 && tw >= 72;
            const big = th >= 96 && tw >= 150;
            // Trop petite pour un nom lisible : la tuile reste, son nom passe à l'étiquette d'accessibilité.
            const tiny = th < 22 || tw < 36;
            const name = lineLabel(line);
            return (
              <Link
                key={line.id}
                to={lineHref(line)}
                className={["mz-tile", `mz-tile--seq${SEQ[g.key] ?? 3}`, roomy ? "" : "mz-tile--slim", big ? "mz-tile--big" : "", tiny ? "mz-tile--tiny" : ""].filter(Boolean).join(" ")}
                style={{ left: x, top: y, width: tw, height: th }}
                aria-label={`${name}${who ? `, ${who}` : ""} : ${money(line.balance, currency, { text: true })}`}
                onClick={(e: MouseEvent) => {
                  // ⌘/Ctrl-clic : la fiche dans un nouvel onglet, comme un lien.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                  e.preventDefault();
                  setOpen({ line, group: g });
                }}
              >
                <span className="mz-nm">
                  <span className="mz-name">{name}</span>
                  {who && roomy && tw >= 110 && <span className="mz-who">{who}</span>}
                </span>
                {(roomy || tw >= 110) && (
                  <span className="mz-vl">
                    <Money value={line.balance} currency={currency} />
                    {big && line.kind === "property" && line.crd > 0 && (
                      <span className="mz-sub">
                        <Money value={line.share * line.value} currency={currency} /> − prêt <Money value={line.share * line.crd} currency={currency} />
                      </span>
                    )}
                  </span>
                )}
              </Link>
            );
          }),
        )}
      </div>
      {open && (
        <Sheet
          open
          recede
          onClose={() => setOpen(null)}
          title={lineLabel(open.line)}
          description={[open.group.label, owners(open.line)].filter(Boolean).join(" · ")}
          footer={
            <Link to={lineHref(open.line)} className="btn-primary ui-btn ui-btn--block mz-open" onClick={() => setOpen(null)}>
              Ouvrir la fiche
            </Link>
          }
        >
          <TileDetail line={open.line} currency={currency} />
        </Sheet>
      )}
      {feet.length > 0 && (
        <ul className="mz-feet">
          {feet.map(({ g }) => (
            <li key={g.key}>
              <i className={`mz-sw mz-tile--seq${SEQ[g.key] ?? 3}`} aria-hidden="true" />
              <b>{g.short}</b> <Money value={g.total} currency={currency} /> · <span className="num">{pct(g.share)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Le contenu de la feuille d'une tuile : la valeur, sa part du patrimoine,
 *  sa variation sur la période, le dernier relevé ; pour un bien, la valeur
 *  et le prêt qui font la part nette. */
function TileDetail({ line, currency }: { line: PatrimoineLine; currency?: string }) {
  return (
    <div className="mz-detail">
      <Money value={line.balance} currency={currency} size="lg" />
      <dl className="mz-facts">
        <dt>Part du patrimoine</dt>
        <dd className="num">{pct(line.weight)}</dd>
        {line.kind === "property" && (
          <>
            <dt>Valeur estimée</dt>
            <dd><Money value={line.share * line.value} currency={currency} /></dd>
            {line.crd > 0 && (
              <>
                <dt>Prêt restant</dt>
                <dd><Money value={line.share * line.crd} currency={currency} /></dd>
              </>
            )}
          </>
        )}
        {line.variation && (
          <>
            <dt>{line.variation.added ? "Ajouté pendant la période" : "Variation de la période"}</dt>
            <dd><Money value={line.variation.delta} currency={currency} signed /></dd>
          </>
        )}
        {line.kind === "account" && line.variation && line.variation.versements !== 0 && (
          <>
            <dt>dont versé</dt>
            <dd><Money value={line.variation.versements} currency={currency} signed /></dd>
          </>
        )}
        {line.reading && (
          <>
            <dt>Dernier relevé</dt>
            <dd>{fmtDate(line.reading, "court")}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
