import type { ReactNode } from "react";
import { Avatar, Button, Callout, Card, Gauge, Glyph, Money, Narrative, RichText, StackedBar } from "../ui";
import { narrative, periodLead, splitParts, type PeriodBreakdown } from "../../utils/growth";
import { fmtPct } from "../../utils/format";
import {
  formatElapsed, interpretation, propertyShares, quasiStable, recapRows, recapTiles, stepLabels, type PointStep, type RecapRow,
} from "./pointModel";
import { PointActions, PointTop, stepGlyph } from "./PointChrome";
import { shortDate } from "./PointStepForms";
import type { PropertyUpdate } from "../../types";

export interface GoalLine {
  /** Profil (foyer) ; absent en périmètre profil. */
  profileId?: string;
  name?: string;
  /** Épargne versée par la personne sur la période. */
  saved?: number;
  target: number;
  targetDate: string | null;
  before: number;
  after: number;
}

export interface AnnualLine {
  year: number;
  before: number | null;
  after: number | null;
}

interface Props {
  eyebrow: string;
  /** null : pas de point précédent, la variation n'a pas de point de départ. */
  breakdown: PeriodBreakdown | null;
  steps: PointStep[];
  /** Étapes validées (les autres ont été passées). */
  savedKeys: Set<string>;
  updates: PropertyUpdate[];
  elapsedMs: number;
  today: string;
  currency: string;
  isFoyer: boolean;
  memberOrder: string[];
  names: (id: string) => string;
  goals: GoalLine[];
  annual: AnnualLine | null;
  hasPer: boolean;
  nextMonth: string;
  onHome: () => void;
}

function pctOf(v: number, target: number): number {
  return target > 0 ? (v / target) * 100 : 0;
}

function RowSub({ row, today, isFoyer, names, currency }: { row: RecapRow; today: string; isFoyer: boolean; names: (id: string) => string; currency: string }) {
  const parts: ReactNode[] = [];
  if (isFoyer) parts.push(row.step.owners.map(names).join(" & "));
  if (row.step.kind === "property") {
    if (Math.round(row.saved) !== 0) parts.push(<><Money value={row.saved} currency={currency} /> remboursés</>);
    if (Math.round(row.market) !== 0) {
      parts.push(<><Money value={row.market} signed tone={row.market < 0 ? "neg" : "pos"} currency={currency} /> réestimation (estimée)</>);
    }
  } else {
    if (Math.round(row.saved) !== 0) {
      parts.push(<><Money value={Math.abs(row.saved)} currency={currency} /> {row.saved > 0 ? "versés" : "retirés"}</>);
    }
    if (Math.round(row.market) !== 0) {
      const what = row.step.kind === "cash" && row.step.valuation === "livrets" ? "intérêts" : "marchés";
      parts.push(<><Money value={row.market} signed tone={row.market < 0 ? "neg" : "pos"} currency={currency} /> {what}</>);
    }
    if (row.step.kind === "cash" && row.step.ceilingPct != null) parts.push(`${fmtPct(row.step.ceilingPct, { decimals: 0 })} du plafond`);
  }
  if (parts.length === 0 && row.step.lastDate) parts.push(`depuis le ${shortDate(row.step.lastDate, today)}`);
  return (
    <span className="pt-row-sub">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {p}
        </span>
      ))}
    </span>
  );
}

/** Récapitulatif : la phrase récit, la décomposition, chaque compte, les objectifs. */
export function PointRecap(p: Props) {
  const { breakdown: b, currency } = p;
  const rows = b ? recapRows(p.steps.filter((s) => p.savedKeys.has(s.key)), b, p.updates) : [];
  const moved = rows.filter((r) => !r.unchanged);
  const still = rows.filter((r) => r.unchanged);
  const parts = b ? splitParts(b) : null;
  const tiles = b ? recapTiles(b) : [];
  const immo = b ? propertyShares(b) : { rembourse: 0, reval: 0 };
  const countSaving = b ? b.perAccount.filter((a) => a.versements > 0.5).length : 0;
  const lesson = b ? interpretation(b) : null;

  return (
    <>
      <PointTop title="Récapitulatif" onClose={p.onHome} closeLabel="Fermer le récapitulatif" />
      <div className="pt-body pt-recap">
        <div className="pt-recap-head">
          <span className="pt-recap-check" aria-hidden="true">
            <Glyph name="check" size={28} />
          </span>
          <div>
            <div className="label-micro">{p.eyebrow}</div>
            <div className="pt-recap-when">
              Fait en {formatElapsed(p.elapsedMs)} · {p.savedKeys.size} {p.savedKeys.size > 1 ? "relevés" : "relevé"}
            </div>
          </div>
        </div>

        {b && parts && (
          <>
            <Narrative parts={narrative(b, periodLead(b.from, b.to))} size="lg" as="h2" currency={currency} />
            {quasiStable(b) ? (
              // −9 € sur 251 k€ : une piste neutre, pas une barre rouge pleine.
              <div className="pt-stable">
                <div className="pt-stable-track" role="img" aria-label="Patrimoine quasi stable" />
                <span className="pt-stable-text">Quasi stable : moins de 0,1 % de variation.</span>
              </div>
            ) : (
              <StackedBar
                height={10}
                label="Décomposition de la variation"
                segments={[
                  { value: parts.epargne, kind: "savings", label: "Épargne" },
                  { value: parts.ajoutes, kind: "added", label: "Comptes ajoutés" },
                  { value: parts.valorisation, kind: parts.valorisation < 0 ? "loss" : "gain", label: "Effet marché" },
                ]}
              />
            )}
            <Card className="pt-net">
              <span className="pt-net-label">Patrimoine net</span>
              <span className="pt-net-values">
                <Money value={b.start} currency={currency} className="u-faint" />
                <Glyph name="arrow" size={14} className="u-faint" />
                <Money value={b.end} currency={currency} size="md" />
              </span>
            </Card>
            <div className={`pt-eq pt-eq--${tiles.length}`}>
              {tiles.map((t, i) => (
                <div key={t.key} className="pt-eq-cell">
                  {i > 0 && (
                    <span className="pt-eq-op" aria-hidden="true">
                      +
                    </span>
                  )}
                  <Card className="pt-eq-box">
                    <span className="label-micro">
                      {t.key === "epargne" ? "Épargne" : t.key === "marche" ? "Effet marché" : "Comptes ajoutés"}
                    </span>
                    <Money
                      value={t.value}
                      signed
                      currency={currency}
                      size="md"
                      tone={t.key === "marche" ? "auto" : undefined}
                      className="pt-eq-num"
                    />
                    <span className="pt-eq-sub">
                      {t.key === "epargne" && (
                        <>
                          {countSaving === 0
                            ? "aucun versement"
                            : `versée sur ${countSaving} ${countSaving > 1 ? "comptes" : "compte"}`}
                          {immo.rembourse > 0 && (
                            <>
                              {" "}
                              + <Money value={immo.rembourse} currency={currency} /> de capital remboursé
                            </>
                          )}
                        </>
                      )}
                      {t.key === "marche" && (
                        <>
                          cours, intérêts
                          {immo.reval !== 0 && (
                            <>
                              , dont <Money value={immo.reval} signed currency={currency} /> de réestimation (estimée)
                            </>
                          )}
                        </>
                      )}
                      {t.key === "ajoutes" && <>ni épargne ni gain</>}
                    </span>
                  </Card>
                </div>
              ))}
            </div>
            {lesson && (
              <Callout>
                <RichText parts={lesson} currency={currency} />
              </Callout>
            )}
          </>
        )}

        {rows.length > 0 && (
          <ul className="pt-rows" aria-label="Comptes mis à jour">
            {moved.map((r) => (
              <li key={r.key} className="pt-row">
                <span className="pt-tile pt-tile--40" aria-hidden="true">
                  <Glyph name={stepGlyph(r.step)} size={18} />
                </span>
                <span className="pt-row-text">
                  <span className="pt-row-label">{r.step.label}</span>
                  <RowSub row={r} today={p.today} isFoyer={p.isFoyer} names={p.names} currency={currency} />
                </span>
                <Money value={r.delta} signed currency={currency} className="pt-row-num" />
              </li>
            ))}
            {still.length > 0 && (
              <li className="pt-row">
                <span className="pt-tile pt-tile--40" aria-hidden="true">
                  <Glyph name="check" size={18} />
                </span>
                <span className="pt-row-text">
                  <span className="pt-row-label">{stepLabels(still.map((r) => r.step), p.isFoyer, p.names).join(", ")}</span>
                  <span className="pt-row-sub">{still.length > 1 ? "inchangés" : "inchangé"}</span>
                </span>
                <span className="pt-row-num u-faint">—</span>
              </li>
            )}
          </ul>
        )}

        {(p.goals.length > 0 || p.annual) && (
          <section aria-label="Objectifs">
            <h2 className="pt-section">{p.isFoyer ? "Par personne" : "Objectifs"}</h2>
            <Card className="pt-goals">
              {p.goals.map((g) => {
                const before = pctOf(g.before, g.target);
                const after = pctOf(g.after, g.target);
                return (
                  <div key={g.profileId ?? "self"} className="pt-goal">
                    <div className="pt-goal-top">
                      {g.name && g.profileId && (
                        <Avatar name={g.name} size={28} variant={p.memberOrder.indexOf(g.profileId) <= 0 ? "solid" : "soft"} />
                      )}
                      <span className="pt-goal-name">
                        {g.name ?? (
                          <>
                            Objectif <Money value={g.target} currency={currency} />
                          </>
                        )}
                      </span>
                      {g.saved != null && Math.round(g.saved) !== 0 && (
                        <span className="pt-goal-saved">
                          <Money value={g.saved} signed currency={currency} /> <span className="u-faint">versés</span>
                        </span>
                      )}
                    </div>
                    <Gauge
                      value={after}
                      size={8}
                      label={`Objectif long terme${g.name ? ` de ${g.name}` : ""}`}
                      start={
                        <>
                          objectif {g.targetDate ? g.targetDate.slice(0, 4) : <Money value={g.target} currency={currency} />} :{" "}
                          {fmtPct(before)} → <b className="u-strong">{fmtPct(after)}</b>
                        </>
                      }
                    />
                  </div>
                );
              })}
              {p.annual && p.annual.after != null && (
                <div className="pt-goal">
                  <div className="pt-goal-top">
                    <span className="pt-goal-name">Objectif {p.annual.year}</span>
                  </div>
                  <Gauge
                    value={p.annual.after}
                    size={8}
                    label={`Objectif ${p.annual.year}`}
                    start={
                      <>
                        progression depuis janvier :{" "}
                        {p.annual.before != null && <>{fmtPct(p.annual.before, { decimals: 0 })} → </>}
                        <b className="u-strong">{fmtPct(p.annual.after, { decimals: 0 })}</b>
                      </>
                    }
                  />
                </div>
              )}
            </Card>
          </section>
        )}

        <Card className="pt-next">
          <span className="pt-tile pt-tile--40" aria-hidden="true">
            <Glyph name="cal" size={18} />
          </span>
          <div>
            <div className="pt-next-title">Prochain point : début {p.nextMonth}</div>
            <div className="pt-next-sub">
              Le compteur « Faire le point » se rallume le 1er {p.nextMonth}.
              {p.hasPer && ` Versements PER déductibles de ${p.today.slice(0, 4)} : jusqu'au 31 décembre.`}
            </div>
          </div>
        </Card>
      </div>
      <PointActions>
        <Button variant="primary" size="lg" block onClick={p.onHome}>
          Retour à l'accueil
        </Button>
      </PointActions>
    </>
  );
}
