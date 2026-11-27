import { useMemo, useState, type ReactNode } from "react";
import { useAppData } from "../AppDataContext";
import { useScope } from "../ScopeContext";
import type { Subscription } from "../types";
import {
  Avatar, AvatarStack, Button, Card, EmptyState, Glyph, IconButton, Legend, Money, PageHeader, Segmented, StackedBar,
  type BarKind,
} from "../components/ui";
import { SubscriptionSheet, type Person } from "../components/abonnements/SubscriptionSheet";
import { useWritesLocked } from "../utils/offline";
import { useDeviceOwner } from "../utils/seenInsights";
import { useMoney } from "../utils/money";
import { todayLocalIso } from "../utils/dates";
import { byPayer, debitsOfMonth, monthStrip, payerOf, totals, yearlyCost, type Debit } from "../utils/subscriptions";
import "../components/patrimoine/plans.css";
import "./AbonnementsPage.css";

/**
 * #/abonnements — les abonnements de consommation (téléphone, box, assurances,
 * streaming) : leur coût sur un an et par mois, qui les paie, puis le
 * calendrier des prélèvements des douze mois qui viennent, ou la liste de tous,
 * du plus cher au moins cher. Ni catégorie, ni flux : seulement leur coût.
 */

type View = "calendrier" | "tous";
type Open = { kind: "add" } | { kind: "edit"; sub: Subscription; owner: string };

/** Teintes espacées sur la rampe : une par personne, l'encre pour le commun. */
const PERSON_KINDS: BarKind[] = ["seq-3", "seq-5", "seq-4", "seq-6", "seq-2"];
const SHARED_KIND: BarKind = "seq-1";
const RHYTHM: Record<number, string> = { 1: "par mois", 2: "tous les 2 mois", 3: "par trimestre", 6: "par semestre", 12: "par an" };
const WEEKDAYS = ["L", "M", "M", "J", "V", "S", "D"];

const monthName = (y: number, m: number) => new Date(y, m - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dayTitle = (date: string) =>
  new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)).toLocaleDateString("fr-FR", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
  });
const shortDate = (date: string) =>
  new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const daysIn = (y: number, m: number) => new Date(y, m, 0).getDate();
/** Les centimes seulement s'il y en a : « 70 € », « 157,74 € ». */
const cents = (x: number) => (Math.round(x * 100) % 100 ? 2 : 0);

export function AbonnementsPage() {
  const app = useAppData();
  const { scope, isFoyer, members } = useScope();
  const locked = useWritesLocked();
  const { owner: device } = useDeviceOwner();
  const money = useMoney();
  const today = todayLocalIso();
  const [view, setView] = useState<View>("calendrier");
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);

  const subs = app.subscriptions ?? [];
  const currency = app.currency;
  const canWrite = !locked;
  const profileId = scope.kind === "profile" ? scope.id : "";
  const people: Person[] = isFoyer
    ? members.map((p) => ({ id: p.id, name: p.name }))
    : app.profiles.filter((p) => p.id === profileId).map((p) => ({ id: p.id, name: p.name }));
  const deviceOwner = isFoyer ? (people.some((p) => p.id === device) ? device : people[0]?.id ?? "") : profileId;
  const nameOf = (key: string) => (key === "shared" ? "Commun" : app.profiles.find((p) => p.id === key)?.name ?? key);
  // Une couleur par personne (dans l'ordre du foyer), puis le commun : la même partout.
  const kindOf = (key: string): BarKind => {
    if (key === "shared") return SHARED_KIND;
    const at = people.findIndex((p) => p.id === key);
    return PERSON_KINDS[Math.min(at < 0 ? people.length : at, PERSON_KINDS.length - 1)];
  };
  const ownerOf = (s: Subscription) => {
    const i = s.id.indexOf(":");
    return isFoyer && i > 0 ? s.id.slice(0, i) : profileId;
  };

  const t = useMemo(() => totals(subs), [subs]);
  const payers = useMemo(() => byPayer(subs, profileId), [subs, profileId]);
  const [y0, m0] = [+today.slice(0, 4), +today.slice(5, 7)];
  const strip = useMemo(() => monthStrip(subs, y0, m0, 12), [subs, y0, m0]);
  const { year, month } = strip[offset];
  const debits = useMemo(() => debitsOfMonth(subs, year, month), [subs, year, month]);
  const sorted = useMemo(
    () => [...subs].sort((a, b) => yearlyCost(b) - yearlyCost(a) || a.label.localeCompare(b.label, "fr")),
    [subs],
  );

  const add = () => setOpen({ kind: "add" });
  const edit = (s: Subscription) => setOpen({ kind: "edit", sub: s, owner: ownerOf(s) });

  if (!app.everLoaded) {
    return (
      <div className="abo-page">
        <PageHeader crumbs={[{ label: "Fiscalité & foyer", href: "/fiscalite" }]} title="Abonnements" />
      </div>
    );
  }

  const mark = (s: Subscription): ReactNode => {
    if (!isFoyer) return null;
    const key = payerOf(s, profileId);
    return key === "shared"
      ? <AvatarStack names={people.map((p) => p.name)} size={22} />
      : <Avatar name={nameOf(key)} size={22} />;
  };

  const row = (s: Subscription, sub: ReactNode, amount: ReactNode) => (
    <button type="button" className="plans-row abo-row" data-label={s.label} disabled={!canWrite} onClick={() => edit(s)}>
      <i className={`abo-tick ui-bar-seg--${kindOf(payerOf(s, profileId))}`} aria-hidden="true" />
      {mark(s)}
      <span className="plans-main">
        <span className="plans-title">{s.label}</span>
        {sub && <span className="plans-sub">{sub}</span>}
      </span>
      {amount}
      {canWrite && <Glyph name="right" size={16} />}
    </button>
  );

  return (
    <div className="abo-page">
      <PageHeader
        crumbs={[{ label: "Fiscalité & foyer", href: "/fiscalite" }]}
        title="Abonnements"
        actions={canWrite && subs.length > 0 ? <Button variant="secondary" icon="plus" onClick={add}>Ajouter</Button> : undefined}
      />

      {subs.length === 0 ? (
        <Card>
          <EmptyState
            icon="cal"
            title="Aucun abonnement"
            action={canWrite ? <Button variant="primary" icon="plus" onClick={add}>Ajouter</Button> : undefined}
          />
        </Card>
      ) : (
        <>
          <section className="abo-hero" aria-label="Coût des abonnements">
            <p className="abo-hero-main">
              <Money value={t.yearly} currency={currency} size="hero" /> <span className="abo-hero-unit">par an</span>
            </p>
            <p className="abo-hero-sub">
              <Money value={t.monthly} currency={currency} /> par mois
            </p>
            {payers.length > 1 && (
              <>
                <StackedBar
                  height={10}
                  label={payers.map((p) => `${nameOf(p.key)} ${money(p.yearly, currency, { text: true })}`).join(", ")}
                  segments={payers.map((p) => ({ value: p.yearly, kind: kindOf(p.key), label: nameOf(p.key) }))}
                />
                <Legend
                  currency={currency}
                  className="abo-legend"
                  items={payers.map((p) => ({ kind: kindOf(p.key), label: nameOf(p.key), amount: p.yearly }))}
                />
              </>
            )}
          </section>

          <Segmented<View>
            label="Vue"
            variant="ui"
            className="abo-views"
            value={view}
            onChange={setView}
            options={[{ value: "calendrier", label: "Calendrier" }, { value: "tous", label: "Tous" }]}
          />

          {view === "calendrier" ? (
            <Card className="abo-cal">
              <section className="abo-cal-body" aria-label={monthName(year, month)}>
                <div className="abo-cal-side">
                  <div className="abo-cal-head">
                    <div className="abo-cal-name">
                      <h2 className="abo-cal-title">{capitalize(monthName(year, month))}</h2>
                      <span className="abo-cal-total" data-testid="abo-month-total">
                        <Money value={strip[offset].total} currency={currency} decimals={cents(strip[offset].total)} />
                      </span>
                    </div>
                    <IconButton icon="left" label="Mois précédent" variant="ghost" disabled={offset === 0} onClick={() => setOffset((o) => o - 1)} />
                    <IconButton icon="right" label="Mois suivant" variant="ghost" disabled={offset === strip.length - 1} onClick={() => setOffset((o) => o + 1)} />
                  </div>
                  <MonthStrip
                    strip={strip}
                    offset={offset}
                    onPick={setOffset}
                    label={(x) => `${monthName(x.year, x.month)} : ${money(x.total, currency, { text: true, decimals: cents(x.total) })}`}
                  />
                  <MonthGrid year={year} month={month} today={today} debits={debits} kindOf={(s) => kindOf(payerOf(s, profileId))} />
                </div>
                <DebitList
                  debits={debits}
                  render={(d) =>
                    row(
                      d.sub,
                      d.sub.every_months !== 1 ? RHYTHM[d.sub.every_months] ?? `tous les ${d.sub.every_months} mois` : null,
                      <Money value={d.sub.amount} currency={currency} decimals={2} className="plans-amount" />,
                    )
                  }
                />
              </section>
            </Card>
          ) : (
            <Card className="abo-all">
              <ul className="plans-list" aria-label="Tous les abonnements">
                {sorted.map((s) => (
                  <li key={s.id}>
                    {row(
                      s,
                      <>
                        <Money value={s.amount} currency={currency} decimals={cents(s.amount)} /> {RHYTHM[s.every_months] ?? `tous les ${s.every_months} mois`}
                        {" · "}
                        {s.every_months === 1 ? `le ${+s.debit_date.slice(8, 10)}` : shortDate(s.debit_date)}
                      </>,
                      <span className="abo-yearly">
                        <Money value={yearlyCost(s)} currency={currency} className="plans-amount" />
                        <span className="abo-yearly-unit">par an</span>
                      </span>,
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {open && (
        <SubscriptionSheet
          sub={open.kind === "edit" ? open.sub : undefined}
          owner={open.kind === "edit" ? open.owner : undefined}
          people={people}
          deviceOwner={deviceOwner}
          onClose={() => setOpen(null)}
          onSaved={async () => { await app.reload(); }}
        />
      )}
    </div>
  );
}

/** Douze mois à partir de celui-ci : une barre par mois, haute de ce qui y est prélevé. */
function MonthStrip({ strip, offset, onPick, label }: {
  strip: { year: number; month: number; total: number }[];
  offset: number;
  onPick: (i: number) => void;
  label: (x: { year: number; month: number; total: number }) => string;
}) {
  const max = Math.max(...strip.map((x) => x.total), 0);
  return (
    <div className="abo-strip" role="group" aria-label="Douze mois">
      {strip.map((x, i) => (
        <button
          key={`${x.year}-${x.month}`}
          type="button"
          className={i === offset ? "abo-strip-m on" : "abo-strip-m"}
          aria-pressed={i === offset}
          aria-label={label(x)}
          onClick={() => onPick(i)}
        >
          {x.month === 1 && i > 0 && <span className="abo-strip-year" aria-hidden="true">{x.year}</span>}
          <span className="abo-strip-track" aria-hidden="true">
            <span className="abo-strip-bar" style={{ height: `${max > 0 ? Math.max(6, (x.total / max) * 100) : 6}%` }} />
          </span>
          <span className="abo-strip-letter" aria-hidden="true">
            {new Date(x.year, x.month - 1, 1).toLocaleDateString("fr-FR", { month: "narrow" }).toUpperCase()}
          </span>
        </button>
      ))}
    </div>
  );
}

/** La grille du mois, lundi en tête : un point par prélèvement, à la couleur de qui paie. */
function MonthGrid({ year, month, today, debits, kindOf }: {
  year: number;
  month: number;
  today: string;
  debits: Debit[];
  kindOf: (s: Subscription) => BarKind;
}) {
  const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const n = daysIn(year, month);
  const pad = (x: number) => String(x).padStart(2, "0");
  return (
    <div className="abo-grid" aria-hidden="true">
      {WEEKDAYS.map((d, i) => <span key={`h${i}`} className="abo-grid-head">{d}</span>)}
      {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
      {Array.from({ length: n }, (_, i) => {
        const date = `${year}-${pad(month)}-${pad(i + 1)}`;
        const here = debits.filter((d) => d.date === date);
        const cls = ["abo-grid-day", date === today && "is-today", date < today && "is-past"].filter(Boolean).join(" ");
        return (
          <span key={date} className={cls}>
            <span className="abo-grid-num">{i + 1}</span>
            <span className="abo-grid-dots">
              {here.slice(0, 3).map((d) => <i key={d.sub.id} className={`ui-bar-seg--${kindOf(d.sub)}`} />)}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/** Les prélèvements du mois, regroupés par jour. */
function DebitList({ debits, render }: { debits: Debit[]; render: (d: Debit) => ReactNode }) {
  const days = [...new Set(debits.map((d) => d.date))];
  return (
    <ul className="abo-days">
      {days.map((date) => (
        <li key={date} data-date={date}>
          <div className="label-micro abo-day-title">{dayTitle(date)}</div>
          <ul className="plans-list">
            {debits.filter((d) => d.date === date).map((d) => <li key={d.sub.id}>{render(d)}</li>)}
          </ul>
        </li>
      ))}
    </ul>
  );
}
