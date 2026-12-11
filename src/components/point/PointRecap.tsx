import type { ReactNode } from "react";
import { Avatar, Button, Card, Gauge, Glyph, Money, Narrative, StackedBar } from "../ui";
import { narrative, periodLead, splitParts, type PeriodBreakdown } from "../../utils/growth";
import { fmtPct } from "../../utils/format";
import {
  formatElapsed, propertyShares, quasiStable, recapRows, recapTiles, stepLabels, type PointStep,
} from "./pointModel";
import { PointActions, PointTop, stepGlyph } from "./PointChrome";
import type { StepValues } from "./pointWrites";
import { cashLabel } from "../../utils/cash";
import type { EquityData } from "../../utils/propertyEquity";

/** Le projet épinglé, avant / après le point. */
export interface GoalLine {
  /** Profil (foyer) ; absent en périmètre profil, ou projet commun épinglé par les deux. */
  profileId?: string;
  /** Foyer : la ou les personnes qui l'ont épinglé. */
  name?: string;
  /** Libellé du projet. */
  label?: string;
  /** Épargne versée par la personne sur la période. */
  saved?: number;
  /** Montant du projet. */
  target: number;
  /** « AAAA-MM » (ou « AAAA-MM-JJ ») ; null : sans date. */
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
  /** Ce que chaque étape validée a enregistré. */
  recorded: Record<string, StepValues>;
  /** Annuler le relevé d'une étape : le toast d'une écriture disparaît à la
   *  suivante, le récap garde ce moyen de le retirer. */
  onUndo?: (key: string) => void;
  /** Étape dont l'annulation est en cours. */
  undoing?: string | null;
  equity: EquityData;
  /** Premier jour de la courbe du patrimoine. */
  historyStart?: string;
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

/** Ce que l'étape a enregistré, tel quel : solde, liquidités, valeur et restant dû. */
function RecordedSub({ step, values, isFoyer, names, currency }: {
  step: PointStep; values: StepValues; isFoyer: boolean; names: (id: string) => string; currency: string;
}) {
  const parts: ReactNode[] = [];
  if (isFoyer) parts.push(step.owners.map(names).join(" & "));
  const versed = (c: number) =>
    Math.abs(c) >= 0.005 && <><Money value={Math.abs(c)} decimals={2} currency={currency} /> {c > 0 ? "versés" : "retirés"}</>;
  if (step.kind === "property" && values.kind === "property") {
    parts.push(<><Money value={values.value} currency={currency} /> · restant dû <Money value={values.crd ?? step.loanCrd ?? 0} currency={currency} /></>);
  } else if (step.kind === "portfolio" && values.kind === "portfolio") {
    parts.push(<>{cashLabel(step.envelope, { lower: true })} <Money value={values.cash} decimals={2} currency={currency} /></>);
    parts.push(versed(values.contribution));
    const moved = step.positions.filter((p, i) => Math.abs((values.shares[i] ?? p.shares) - p.shares) > 1e-9).length;
    if (moved > 0) parts.push(`${moved} ${moved > 1 ? "lignes recomptées" : "ligne recomptée"}`);
  } else if (values.kind === "cash") {
    parts.push(<Money value={values.balance} decimals={2} currency={currency} />);
    parts.push(versed(values.contribution));
  } else if (step.kind === "quiet" && values.kind === "quiet") {
    parts.push(step.lines.map((l) => l.label).join(" · "));
    parts.push(versed(values.lines.reduce((t, l) => t + l.contribution, 0)));
  }
  return (
    <span className="pt-row-sub">
      {parts.filter(Boolean).map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {p}
        </span>
      ))}
    </span>
  );
}

const RECAP_TILE_LABEL = { epargne: "Épargne versée", pret: "Prêt remboursé", marche: "Effet marché", ajoutes: "Comptes ajoutés" } as const;

/** Récapitulatif : la phrase récit, la décomposition, ce qui a été enregistré, les objectifs. */
export function PointRecap(p: Props) {
  const { breakdown: b, currency } = p;
  const recorded = p.steps.filter((s) => p.savedKeys.has(s.key) && p.recorded[s.key]);
  const labels = stepLabels(recorded, p.isFoyer, p.names);
  const rows = new Map((b ? recapRows(recorded, b, p.equity, p.historyStart) : []).map((r) => [r.key, r]));
  const parts = b ? splitParts(b) : null;
  const tiles = b ? recapTiles(b) : [];
  const immo = b ? propertyShares(b) : { rembourse: 0, reval: 0 };
  const countSaving = b ? b.perAccount.filter((a) => a.versements > 0.5).length : 0;
  // « Sans mouvement » compte un relevé par compte.
  const count = recorded.reduce((t, s) => t + (s.kind === "quiet" ? s.lines.length : 1), 0);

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
              Fait en {formatElapsed(p.elapsedMs)} · {count} {count > 1 ? "relevés" : "relevé"}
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
                  { value: parts.epargne, kind: "savings", label: "Épargne versée" },
                  { value: parts.pret, kind: "savings2", label: "Prêt remboursé" },
                  { value: parts.ajoutes, kind: "added", label: "Comptes ajoutés" },
                  { value: parts.valorisation, kind: parts.valorisation < 0 ? "loss" : "gain", label: "Effet marché" },
                ]}
              />
            )}
            <Card className="pt-net">
              <span className="pt-net-label">Patrimoine</span>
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
                      {RECAP_TILE_LABEL[t.key]}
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
                      {t.key === "epargne" &&
                        (countSaving === 0 ? "aucun versement" : `sur ${countSaving} ${countSaving > 1 ? "comptes" : "compte"}`)}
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
          </>
        )}

        {recorded.length > 0 && (
          <ul className={p.onUndo ? "pt-rows pt-rows--undo" : "pt-rows"} aria-label="Relevés enregistrés">
            {recorded.map((s, i) => {
              const r = rows.get(s.key);
              return (
                <li key={s.key} className="pt-row">
                  <span className="pt-tile pt-tile--40" aria-hidden="true">
                    <Glyph name={stepGlyph(s)} size={18} />
                  </span>
                  <span className="pt-row-text">
                    <span className="pt-row-label">{labels[i]}</span>
                    <RecordedSub step={s} values={p.recorded[s.key]} isFoyer={p.isFoyer} names={p.names} currency={currency} />
                  </span>
                  {r && !r.unchanged ? (
                    <Money value={r.delta} signed currency={currency} className="pt-row-num" />
                  ) : (
                    <span className="pt-row-num u-faint">—</span>
                  )}
                  {p.onUndo && (
                    <button
                      type="button"
                      className="pt-link pt-link--muted pt-row-undo"
                      aria-label={`Annuler le relevé de ${labels[i]}`}
                      disabled={p.undoing != null}
                      onClick={() => p.onUndo?.(s.key)}
                    >
                      Annuler
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {(p.goals.length > 0 || p.annual) && (
          <section aria-label="Objectifs">
            <h2 className="pt-section">{p.isFoyer ? "Par personne" : "Objectifs"}</h2>
            <Card className="pt-goals">
              {p.goals.map((g, i) => {
                const before = pctOf(g.before, g.target);
                const after = pctOf(g.after, g.target);
                return (
                  <div key={g.profileId ?? `goal-${i}`} className="pt-goal">
                    <div className="pt-goal-top">
                      {g.name && g.profileId && (
                        <Avatar name={g.name} size={28} variant={p.memberOrder.indexOf(g.profileId) <= 0 ? "solid" : "soft"} />
                      )}
                      <span className="pt-goal-name">
                        {g.name && g.label ? `${g.name} · ${g.label}` : g.name ?? g.label ?? (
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
                      label={`${g.label ?? "Objectif"}${g.name ? ` de ${g.name}` : ""}`}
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
                        progression :{" "}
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
            {p.hasPer && <div className="pt-next-sub">Versements PER {p.today.slice(0, 4)} déductibles jusqu'au 31 décembre.</div>}
          </div>
        </Card>
      </div>
      <PointActions>
        <Button variant="primary" size="lg" block onClick={p.onHome}>
          Terminer
        </Button>
      </PointActions>
    </>
  );
}
