import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Avatar, Button, Glyph, Money, Pct } from "../ui";
import { CountInt, CountUp } from "./CountUp";
import type { StoryCard } from "./BilanStories";
import { EASE, ROUTE_MS, STAGGER_MS, routeTransition } from "../../motion";
import { splitScopedId } from "../../ScopeContext";
import { fmtDate } from "../../utils/format";
import { monthTitle, type Bilan, type BilanMonth } from "../../utils/bilan";

/**
 * Les cartes du bilan. Chacune porte UN chiffre fort et une accroche courte,
 * sans phrase d'explication. Le violet plein y est le signal de la carte (le
 * mois record, le bout de la courbe, les mois relevés…). La variation n'est
 * jamais verte d'office : épargne (violet), comptes ajoutés (hachuré) et
 * valorisation (vert ou rouge) restent séparés, comme partout (growth.ts).
 */

export interface BilanPerson {
  id: string;
  name: string;
  /** Rang dans le foyer : le premier en violet plein, les autres en pâle (Avatar). */
  rank: number;
  bilan: Bilan | null;
}

export interface BilanCardsInput {
  year: number;
  bilan: Bilan;
  /** « Camille », ou le nom du foyer. */
  scopeName: string;
  /** Membres du foyer (vide en vue profil). */
  people: BilanPerson[];
  currency: string;
  names: (profileId: string) => string;
  /** Impôt en moins estimé des versements PER (perTaxSaving) ; null : TMI inconnue. */
  perSaving: number | null;
  /** Autres années relisibles. */
  years: number[];
  onReplay: () => void;
  onClose: () => void;
  onYear: (year: number) => void;
}

// ─── Mouvement ───────────────────────────────────────────────────────────────

/** Entrée en scène des éléments d'une carte : trois crans de liste entre deux
 *  éléments (une carte ne liste pas, elle se dévoile). */
const step = (i: number) => (i * 3 * STAGGER_MS) / 1000;
/** Tracé d'une courbe, d'un anneau, d'une jauge : deux durées de route. */
const DRAW_S = (2 * ROUTE_MS) / 1000;

function Reveal({ i = 0, className, as, children }: { i?: number; className?: string; as?: "li"; children: ReactNode }) {
  const C = as === "li" ? motion.li : motion.div;
  return (
    <C className={className} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...routeTransition, delay: step(i) }}>
      {children}
    </C>
  );
}

function Head({ eyebrow, title }: { eyebrow?: string; title: ReactNode }) {
  return (
    <Reveal i={0} className="bl-top">
      {eyebrow && <div className="label-micro bl-eyebrow">{eyebrow}</div>}
      <h2 className="bl-title">{title}</h2>
    </Reveal>
  );
}

/** Le chiffre fort, plus petit au-delà de six chiffres (1 234 567 €). */
function Hero({ value, currency, signed, tone, delay, center }: {
  value: number; currency: string; signed?: boolean; tone?: "auto"; delay?: number; center?: boolean;
}) {
  const long = Math.abs(Math.round(value)) >= 1_000_000;
  return (
    <CountUp
      value={value}
      currency={currency}
      signed={signed}
      tone={tone}
      delay={delay}
      className={["bl-hero", long && "bl-hero--long", center && "bl-hero--center"].filter(Boolean).join(" ")}
    />
  );
}

// ─── Graphiques ──────────────────────────────────────────────────────────────

const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;

/** Courbe du patrimoine sur l'année : tracée à l'arrivée, aire en dégradé.
 *  Elle prend la hauteur que la carte lui laisse : la boîte est mesurée et la
 *  courbe dessinée à ses dimensions (un tracé étiré déformerait le trait et
 *  fausserait son animation). */
function YearCurve({ curve }: { curve: { date: string; total: number }[] }) {
  const reduced = useReducedMotion() ?? false;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const ready = size && size.w > 0 && size.h > 0 && curve.length >= 2;
  let line = "";
  let area = "";
  let start: number[] = [0, 0];
  let end: number[] = [0, 0];
  if (ready) {
    const { w: W, h: H } = size;
    const x0 = dayNum(curve[0].date);
    const span = Math.max(1, dayNum(curve[curve.length - 1].date) - x0);
    const vals = curve.map((p) => p.total);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const range = hi - lo || 1;
    const PAD = 10;
    // Au plus ~140 points : la courbe reste nette sans peser.
    const every = Math.max(1, Math.ceil(curve.length / 140));
    const pts = curve.filter((_, i) => i % every === 0 || i === curve.length - 1).map((p) => [
      PAD + ((dayNum(p.date) - x0) / span) * (W - 2 * PAD),
      H - PAD - ((p.total - lo) / range) * (H - 2 * PAD - 8),
    ]);
    line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
    area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H} L${pts[0][0].toFixed(1)} ${H} Z`;
    start = pts[0];
    end = pts[pts.length - 1];
  }
  return (
    <div className="bl-curve" ref={box}>
      {ready && (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
          <defs>
            <linearGradient id="bl-curve-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className="bl-curve-stop-a" />
              <stop offset="100%" className="bl-curve-stop-b" />
            </linearGradient>
          </defs>
          <motion.path
            d={area}
            className="bl-curve-area"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: DRAW_S, ease: EASE, delay: step(2) + DRAW_S / 2 }}
          />
          <motion.path
            d={line}
            className="bl-curve-line"
            initial={{ pathLength: reduced ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: DRAW_S, ease: EASE, delay: step(2) }}
          />
          <circle cx={start[0]} cy={start[1]} r="5" className="bl-curve-start" />
          <motion.circle
            cx={end[0]}
            cy={end[1]}
            r="7"
            className="bl-curve-end"
            style={{ transformOrigin: `${end[0]}px ${end[1]}px` }}
            initial={{ scale: reduced ? 1 : 0 }}
            animate={{ scale: 1 }}
            transition={{ ...routeTransition, delay: step(2) + DRAW_S }}
          />
        </svg>
      )}
    </div>
  );
}

interface Part {
  key: string;
  kind: "savings" | "savings2" | "added" | "gain" | "loss";
  label: string;
  value: number;
  signed?: boolean;
  tone?: "pos" | "neg";
}

function partsOf(p: Bilan["parts"]): Part[] {
  const out: Part[] = [];
  if (p.epargne !== 0) out.push({ key: "epargne", kind: "savings", label: p.epargne < 0 ? "Retiré" : "Épargne versée", value: p.epargne });
  // Le capital des prêts remboursé : à part de l'épargne versée (lot E), violet atténué.
  if (p.pret !== 0) out.push({ key: "pret", kind: "savings2", label: "Prêt remboursé", value: p.pret });
  if (p.valorisation !== 0) {
    const neg = p.valorisation < 0;
    out.push({ key: "valo", kind: neg ? "loss" : "gain", label: "Valorisation", value: p.valorisation, signed: true, tone: neg ? "neg" : "pos" });
  }
  if (p.ajoutes !== 0) out.push({ key: "ajoutes", kind: "added", label: "Comptes ajoutés", value: p.ajoutes });
  return out;
}

/** Barre épaisse, segments qui s'allongent l'un après l'autre, puis la légende. */
function SplitBar({ parts, currency, at = 2 }: { parts: Part[]; currency: string; at?: number }) {
  const total = parts.reduce((t, p) => t + Math.abs(p.value), 0) || 1;
  return (
    <div className="bl-split">
      <div className="bl-split-bar" role="img" aria-label={parts.map((p) => `${p.label} ${Math.round((Math.abs(p.value) / total) * 100)} %`).join(", ")}>
        {parts.map((p, i) => (
          <motion.i
            key={p.key}
            className={`bl-split-seg ui-bar-seg--${p.kind}`}
            style={{ flexGrow: Math.abs(p.value), originX: 0 }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ ...routeTransition, delay: step(at + i) }}
          />
        ))}
      </div>
      <ul className="bl-legend">
        {parts.map((p, i) => (
          <motion.li
            key={p.key}
            className="bl-legend-row"
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ ...routeTransition, delay: step(at + 1 + i) }}
          >
            <i className={`bl-swatch ui-bar-seg--${p.kind}`} aria-hidden="true" />
            <span className="bl-legend-label">{p.label}</span>
            <Money value={p.value} currency={currency} size="md" signed={p.signed} tone={p.tone} />
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

const INITIALS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

interface Column {
  /** Une valeur par série, empilées (au plus deux). */
  values: number[];
  best?: boolean;
}

/**
 * Douze colonnes, une par mois. Une colonne négative descend sous la ligne
 * zéro. `series` nomme les classes des segments empilés (de bas en haut).
 */
function MonthColumns({ cols, series, quiet = false, at = 2, grow = false }: {
  cols: (Column | null)[]; series: string[]; quiet?: boolean; at?: number; grow?: boolean;
}) {
  const totals = cols.map((c) => (c ? c.values.reduce((t, v) => t + v, 0) : 0));
  const up = Math.max(0, ...totals);
  const down = Math.max(0, ...totals.map((t) => -t));
  const scale = up + down || 1;
  const zero = (down / scale) * 100;
  return (
    <div className={["bl-bars", quiet && "bl-bars--quiet", grow && "bl-bars--grow"].filter(Boolean).join(" ")} aria-hidden="true">
      {INITIALS.map((ini, i) => {
        const c = cols[i];
        const total = totals[i];
        const pos = total >= 0;
        const h = c && total !== 0 ? Math.max(1.5, (Math.abs(total) / scale) * 100) : 0;
        return (
          <div key={i} className="bl-bar-col">
            <div className="bl-bar-track" style={{ "--bl-zero": `${zero}%` } as CSSProperties}>
              {h > 0 && (
                <motion.span
                  className={["bl-bar", pos ? "bl-bar--up" : "bl-bar--down", c?.best && "bl-bar--best", series.length > 1 && "bl-bar--stack"].filter(Boolean).join(" ")}
                  style={pos ? { bottom: `${zero}%`, height: `${h}%`, originY: 1 } : { top: `${100 - zero}%`, height: `${h}%`, originY: 0 }}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ ...routeTransition, delay: step(at) + (i * STAGGER_MS) / 1000 }}
                >
                  {series.length > 1 && pos &&
                    c!.values.map((v, k) => (v > 0 ? <i key={k} className={`bl-bar-part ${series[k]}`} style={{ flexGrow: v }} /> : null))}
                </motion.span>
              )}
            </div>
            {!quiet && <span className={c?.best ? "bl-bar-ini bl-bar-ini--best" : "bl-bar-ini"}>{ini}</span>}
          </div>
        );
      })}
    </div>
  );
}

function monthCols(months: BilanMonth[], best?: string | null): (Column | null)[] {
  const byMonth = new Map(months.map((m) => [+m.month.slice(5, 7) - 1, m]));
  return INITIALS.map((_, i) => {
    const m = byMonth.get(i);
    return m ? { values: [m.progress], best: m.month === best } : null;
  });
}

/** Anneau : la part d'un tout (le compte qui a porté, dans les gains). */
function Ring({ ratio, at = 2 }: { ratio: number; at?: number }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <svg className="bl-ring" viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="52" className="bl-ring-track" />
      <motion.circle
        cx="60"
        cy="60"
        r="52"
        className="bl-ring-arc"
        transform="rotate(-90 60 60)"
        initial={{ pathLength: reduced ? ratio : 0 }}
        animate={{ pathLength: ratio }}
        transition={{ duration: DRAW_S, ease: EASE, delay: step(at) }}
      />
    </svg>
  );
}

/** Cadran des mois relevés : douze points autour du chiffre, en partant de janvier en haut. */
function MonthDial({ filled, children }: { filled: boolean[]; children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <div className="bl-dial">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        {filled.map((on, i) => {
          const a = ((-90 + i * 30) * Math.PI) / 180;
          const cx = 100 + 86 * Math.cos(a);
          const cy = 100 + 86 * Math.sin(a);
          return (
            <motion.circle
              key={i}
              cx={cx}
              cy={cy}
              r={on ? 9 : 6.5}
              className={on ? "bl-dot bl-dot--on" : "bl-dot"}
              style={{ transformOrigin: `${cx}px ${cy}px` }}
              initial={{ scale: reduced ? 1 : 0 }}
              animate={{ scale: 1 }}
              transition={{ ...routeTransition, delay: step(2) + (i * STAGGER_MS) / 1000 }}
            />
          );
        })}
      </svg>
      <div className="bl-dial-center">{children}</div>
    </div>
  );
}

// ─── Cartes ──────────────────────────────────────────────────────────────────

/** « Livret A » ; en foyer, la pastille du titulaire devant. */
function AccountName({ id, label, names, people }: { id: string; label: string; names: (id: string) => string; people: BilanPerson[] }) {
  const owner = people.length ? splitScopedId(id)?.profileId : undefined;
  const rank = people.find((p) => p.id === owner)?.rank ?? 0;
  return (
    <span className="bl-acct">
      {owner && <Avatar name={names(owner)} size={22} variant={rank === 0 ? "solid" : "soft"} />}
      <span className="bl-acct-label">{label}</span>
    </span>
  );
}

function Who({ people, scopeName }: { people: BilanPerson[]; scopeName: string }) {
  return (
    <span className="bl-who">
      {people.length > 0 && (
        <span className="ui-av-stack ui-av-stack--card">
          {people.map((p) => <Avatar key={p.id} name={p.name} size={28} variant={p.rank === 0 ? "solid" : "soft"} />)}
        </span>
      )}
      {scopeName}
    </span>
  );
}

export function bilanCards(a: BilanCardsInput): StoryCard[] {
  const { bilan: b, year, currency, people, names } = a;
  const w = b.window;
  // En foyer, la première carte commune dit qu'on passe à « ensemble » ;
  // les suivantes portent la pastille du titulaire là où c'est utile.
  const lead = people.length > 0 ? "Ensemble · " : "";
  const cards: StoryCard[] = [];

  // 1. Couverture.
  cards.push({
    key: "cover",
    label: `Bilan ${year}`,
    tone: "bl-tone-cover",
    render: ({ next }) => (
      <>
        <div className="bl-mid bl-mid--cover">
          <Reveal i={0}>
            <Who people={people} scopeName={a.scopeName} />
          </Reveal>
          <motion.div
            className="num bl-year"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: DRAW_S, ease: EASE, delay: step(1) }}
          >
            {year}
          </motion.div>
          <MonthColumns cols={monthCols(b.months)} series={[]} quiet at={2} />
        </div>
        <Reveal i={4} className="bl-foot">
          <Button variant="primary" size="lg" block iconEnd="arrow" onClick={next}>
            Découvrir
          </Button>
        </Reveal>
      </>
    ),
  });

  // 2. Chacun (foyer) : une carte par personne.
  for (const p of people) {
    if (!p.bilan) continue;
    const pb = p.bilan;
    cards.push({
      key: `person-${p.id}`,
      label: p.name,
      tone: p.rank === 0 ? "bl-tone-a" : "bl-tone-b",
      render: () => (
        <>
          <Reveal i={0} className="bl-top">
            <div className="label-micro bl-eyebrow">Chacun</div>
            <h2 className="bl-title bl-title--who">
              <Avatar name={p.name} size={40} variant={p.rank === 0 ? "solid" : "soft"} />
              {p.name}
            </h2>
          </Reveal>
          <div className="bl-mid">
            <Reveal i={1}>
              <Hero value={pb.parts.delta} currency={currency} signed />
            </Reveal>
            <SplitBar parts={partsOf(pb.parts)} currency={currency} at={2} />
          </div>
          <Reveal i={5} className="bl-foot bl-foot--row">
            <span className="bl-foot-label">{fmtDate(pb.window.to)}</span>
            <Money value={pb.end} currency={currency} size="md" />
          </Reveal>
        </>
      ),
    });
  }

  // 3. Patrimoine : départ → arrivée.
  cards.push({
    key: "patrimoine",
    label: "Patrimoine",
    tone: "bl-tone-a",
    render: () => (
      <>
        <Head eyebrow={`${lead}Patrimoine`} title={`Au ${fmtDate(w.to)}`} />
        <div className="bl-mid bl-mid--fill">
          <Reveal i={1}>
            <Hero value={b.end} currency={currency} />
          </Reveal>
          <Reveal i={2} className="bl-grow">
            <YearCurve curve={b.curve} />
          </Reveal>
        </div>
        <Reveal i={4} className="bl-foot bl-foot--row">
          <span className="bl-foot-label">{w.startsLate ? fmtDate(w.from) : `1er janv. ${year}`}</span>
          <Money value={b.start} currency={currency} size="md" tone="muted" />
        </Reveal>
      </>
    ),
  });

  // 4. D'où vient la variation.
  const parts = partsOf(b.parts);
  if (parts.length > 0) {
    cards.push({
      key: "variation",
      label: "Variation",
      tone: "bl-tone-b",
      render: () => (
        <>
          <Head eyebrow="Variation" title={b.parts.delta >= 0 ? "D'où vient la hausse" : "D'où vient la baisse"} />
          <div className="bl-mid bl-mid--low">
            <Reveal i={1}>
              <Hero value={b.parts.delta} currency={currency} signed />
            </Reveal>
            <SplitBar parts={parts} currency={currency} at={2} />
          </div>
        </>
      ),
    });
  }

  // 5. Le mois record.
  if (b.bestMonth && b.bestMonth.progress > 0) {
    const m = b.bestMonth;
    cards.push({
      key: "mois",
      label: "Mois record",
      tone: "bl-tone-c",
      render: () => (
        <>
          <Reveal i={0} className="bl-top">
            <div className="label-micro bl-eyebrow">Mois record</div>
            <div className="bl-word">{monthTitle(m.month)}</div>
          </Reveal>
          <div className="bl-mid bl-mid--fill">
            <Reveal i={1}>
              <CountUp value={m.progress} currency={currency} signed className="bl-hero bl-hero--sub" />
            </Reveal>
            <div className="bl-grow bl-grow--bars">
              <MonthColumns cols={monthCols(b.months, m.month)} series={[]} grow at={2} />
            </div>
          </div>
          <Reveal i={5} className="bl-foot bl-foot--pairs">
            {m.epargne !== 0 && (
              <span className="bl-pair">
                <i className="bl-swatch ui-bar-seg--savings" aria-hidden="true" />
                Épargne <Money value={m.epargne} currency={currency} size="sm" />
              </span>
            )}
            {m.pret !== 0 && (
              <span className="bl-pair">
                <i className="bl-swatch ui-bar-seg--savings2" aria-hidden="true" />
                Prêt <Money value={m.pret} currency={currency} size="sm" />
              </span>
            )}
            {m.valorisation !== 0 && (
              <span className="bl-pair">
                <i className={`bl-swatch ui-bar-seg--${m.valorisation < 0 ? "loss" : "gain"}`} aria-hidden="true" />
                Valorisation <Money value={m.valorisation} currency={currency} size="sm" signed tone={m.valorisation < 0 ? "neg" : "pos"} />
              </span>
            )}
          </Reveal>
        </>
      ),
    });
  }

  // 6. Le compte qui a le plus porté.
  if (b.topAccount) {
    const t = b.topAccount;
    const share = b.gainsTotal > 0 ? Math.min(1, t.gain / b.gainsTotal) : 0;
    cards.push({
      key: "compte",
      label: "Le compte qui a le plus porté",
      tone: "bl-tone-d",
      render: () => (
        <>
          <Head eyebrow="Le compte qui a le plus porté" title={<AccountName id={t.account.id} label={t.account.label} names={names} people={people} />} />
          <div className="bl-mid bl-mid--center">
            <Reveal i={1} className="bl-ring-wrap">
              <Ring ratio={share} />
              <div className="bl-ring-center">
                <Pct value={share} ratio decimals={0} className="bl-ring-pct" />
                <span className="bl-ring-label">des gains</span>
              </div>
            </Reveal>
            <Reveal i={3}>
              <Hero value={t.gain} currency={currency} signed tone="auto" delay={step(3)} center />
            </Reveal>
          </div>
          {t.versements > 0 && (
            <Reveal i={5} className="bl-foot bl-foot--row">
              <span className="bl-foot-label">Versé</span>
              <Money value={t.versements} currency={currency} size="md" tone="muted" />
            </Reveal>
          )}
        </>
      ),
    });
  }

  // 7. Intérêts et dividendes.
  const income = b.income.interest + b.income.dividends;
  if (income >= 1) {
    const cols = b.incomeMonths.map((m) => (m.interest + m.dividends > 0 ? { values: [m.interest, m.dividends] } : null));
    cards.push({
      key: "revenus",
      label: "Intérêts et dividendes",
      tone: "bl-tone-a",
      render: () => (
        <>
          <Head eyebrow="Revenus" title="Intérêts et dividendes" />
          <div className="bl-mid bl-mid--fill">
            <Reveal i={1}>
              <Hero value={income} currency={currency} />
            </Reveal>
            <div className="bl-grow bl-grow--bars">
              <MonthColumns cols={cols} series={["bl-bar-part--int", "bl-bar-part--div"]} grow at={2} />
            </div>
            <ul className="bl-rows">
              {b.income.interest >= 0.5 && (
                <Reveal i={3} as="li" className="bl-row">
                  <span className="bl-tile bl-tile--int" aria-hidden="true"><Glyph name="layers" size={18} /></span>
                  <span className="bl-row-label">Intérêts</span>
                  <Money value={b.income.interest} currency={currency} size="md" />
                </Reveal>
              )}
              {b.income.dividends >= 0.5 && (
                <Reveal i={4} as="li" className="bl-row">
                  <span className="bl-tile bl-tile--div" aria-hidden="true"><Glyph name="coin" size={18} /></span>
                  <span className="bl-row-label">Dividendes</span>
                  <Money value={b.income.dividends} currency={currency} size="md" />
                </Reveal>
              )}
            </ul>
          </div>
          <Reveal i={5} className="bl-foot">
            <span className="label-micro">Brut estimé</span>
          </Reveal>
        </>
      ),
    });
  }

  // 8. PER déductible.
  if (b.hasPer && b.perDeductible >= 1) {
    const rows = people.filter((p) => (p.bilan?.perDeductible ?? 0) >= 1);
    const saving = a.perSaving != null && a.perSaving >= 1 ? a.perSaving : null;
    const cols = b.perMonths.map((v) => (v > 0 ? { values: [v] } : null));
    cards.push({
      key: "per",
      label: "PER déductible",
      tone: "bl-tone-c",
      render: () => (
        <>
          <Head eyebrow="PER" title="Versé et déductible" />
          <div className="bl-mid bl-mid--fill">
            <Reveal i={1}>
              <Hero value={b.perDeductible} currency={currency} />
            </Reveal>
            <div className="bl-grow bl-grow--bars">
              <MonthColumns cols={cols} series={[]} grow at={2} />
            </div>
            {(rows.length > 0 || saving != null) && (
              <ul className="bl-rows">
                {rows.map((p, i) => (
                  <Reveal key={p.id} i={3 + i} as="li" className="bl-row">
                    <Avatar name={p.name} size={28} variant={p.rank === 0 ? "solid" : "soft"} />
                    <span className="bl-row-label">{p.name}</span>
                    <Money value={p.bilan!.perDeductible} currency={currency} size="md" />
                  </Reveal>
                ))}
                {saving != null && (
                  <Reveal i={3 + rows.length} as="li" className="bl-row">
                    <span className="bl-tile bl-tile--save" aria-hidden="true"><Glyph name="fisc" size={18} /></span>
                    <span className="bl-row-label">Impôt en moins, estimé</span>
                    <Money value={saving} currency={currency} size="md" />
                  </Reveal>
                )}
              </ul>
            )}
          </div>
        </>
      ),
    });
  }

  // 9. Plafonds.
  if (b.ceilings.length > 0) {
    const reached = b.ceilings.filter((c) => c.reached).length;
    const top = b.ceilings[0];
    const shown = b.ceilings.slice(0, 4);
    cards.push({
      key: "plafonds",
      label: "Plafonds",
      tone: "bl-tone-d",
      render: () => (
        <>
          <Head
            eyebrow="Plafonds"
            title={reached > 0 ? (reached > 1 ? "Plafonds atteints" : "Plafond atteint") : <AccountName id={top.account.id} label={top.account.label} names={names} people={people} />}
          />
          <div className="bl-mid bl-mid--low">
            <Reveal i={1}>
              {reached > 0 ? (
                <span className="bl-big">
                  <CountInt value={reached} className="bl-int" />
                  <span className="bl-int-of num">/ {b.ceilings.length}</span>
                </span>
              ) : (
                <span className="bl-big"><Pct value={top.ratio} ratio decimals={0} className="bl-int" /></span>
              )}
            </Reveal>
            <ul className="bl-gauges">
              {shown.map((c, i) => (
                <Reveal key={c.account.id} i={2 + i} as="li" className="bl-gauge">
                  <div className="bl-gauge-head">
                    <AccountName id={c.account.id} label={c.account.label} names={names} people={people} />
                    {c.reached ? (
                      <span className="bl-gauge-ok"><Glyph name="check" size={14} /><Pct value={1} ratio decimals={0} /></span>
                    ) : (
                      <Pct value={c.ratio} ratio decimals={0} className="bl-gauge-pct" />
                    )}
                  </div>
                  <div className="bl-gauge-track">
                    <motion.i
                      className={c.reached ? "bl-gauge-fill bl-gauge-fill--full" : "bl-gauge-fill"}
                      style={{ width: `${c.ratio * 100}%`, originX: 0 }}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: DRAW_S, ease: EASE, delay: step(3 + i) }}
                    />
                  </div>
                </Reveal>
              ))}
            </ul>
          </div>
        </>
      ),
    });
  }

  // 10. Mois relevés.
  const logged = b.pointMonths.filter(Boolean).length;
  if (logged > 0) {
    const total = w.ongoing ? +w.to.slice(5, 7) : 12;
    cards.push({
      key: "points",
      label: "Mois relevés",
      tone: "bl-tone-b",
      render: () => (
        <>
          <Head eyebrow="Régularité" title={logged > 1 ? "Mois relevés" : "Mois relevé"} />
          <div className="bl-mid bl-mid--center">
            <Reveal i={1}>
              <MonthDial filled={b.pointMonths}>
                <CountInt value={logged} className="bl-dial-num" delay={step(2)} />
                <span className="num bl-dial-of">/ {total}</span>
              </MonthDial>
            </Reveal>
          </div>
        </>
      ),
    });
  }

  // 11. Fin.
  cards.push({
    key: "fin",
    label: `${year} en bref`,
    tone: "bl-tone-cover",
    render: () => (
      <>
        <Head title={`${year} en bref`} />
        <div className="bl-mid bl-mid--low">
          <dl className="bl-recap">
            {[
              { k: "Patrimoine", v: <Money value={b.end} currency={currency} size="md" /> },
              { k: b.parts.epargne < 0 ? "Retiré" : "Épargne versée", v: <Money value={b.parts.epargne} currency={currency} size="md" /> },
              ...(b.parts.pret !== 0 ? [{ k: "Prêt remboursé", v: <Money value={b.parts.pret} currency={currency} size="md" /> }] : []),
              { k: "Valorisation", v: <Money value={b.parts.valorisation} currency={currency} size="md" signed tone={b.parts.valorisation < 0 ? "neg" : "pos"} /> },
              ...(income >= 1 ? [{ k: "Revenus", v: <Money value={income} currency={currency} size="md" /> }] : []),
            ].map((row, i) => (
              <Reveal key={row.k} i={1 + i} className="bl-recap-row">
                <dt>{row.k}</dt>
                <dd>{row.v}</dd>
              </Reveal>
            ))}
          </dl>
          {a.years.length > 0 && (
            <Reveal i={5} className="bl-years">
              {a.years.map((y) => (
                <button key={y} type="button" className="bl-year-chip num" onClick={() => a.onYear(y)}>
                  {y}
                </button>
              ))}
            </Reveal>
          )}
        </div>
        <Reveal i={5} className="bl-foot bl-foot--actions">
          <Button variant="secondary" size="lg" icon="refresh" onClick={a.onReplay}>
            Revoir
          </Button>
          <Button variant="primary" size="lg" onClick={a.onClose}>
            Fermer
          </Button>
        </Reveal>
      </>
    ),
  });

  return cards;
}
