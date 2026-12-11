import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { joinNames, splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { Avatar, Button, EmptyState, Glyph, Money, PageHeader, Segmented } from "../components/ui";
import { patrimoinePath, readPatrimoineFilters, type PatrimoineFilters } from "../components/shell/routes";
import { AccountForm } from "../components/AccountForm";
import { NewPropertySheet } from "../components/patrimoine/PropertySheets";
import { buildPatrimoine, GROUP_META, type PatrimoineData } from "../components/patrimoine/patrimoineModel";
import { ClassGroupCard, EnvelopeGroupCard } from "../components/patrimoine/AccountGroupCard";
import { PatrimoineSummary } from "../components/patrimoine/PatrimoineSummary";
import { ProjectionCard } from "../components/patrimoine/ProjectionCard";
import { IncomeCard } from "../components/patrimoine/IncomeCard";
import { euroFundRate, incomeByMonth, lastMonths } from "../utils/livrets";
import { useOwners } from "../components/patrimoine/AccountCells";
import { periodStart, type GrowthPeriod } from "../utils/growth";
import { todayLocalIso } from "../utils/dates";
import { useIsPhone } from "../platform";
import "../components/patrimoine/patrimoine.css";

type VarPeriod = Exclude<GrowthPeriod, "Tout">;
const PERIOD_KEY = "scrat.patrimoine.period";

function readPeriod(): VarPeriod {
  try {
    const v = localStorage.getItem(PERIOD_KEY);
    if (v === "1M" || v === "3M" || v === "YTD" || v === "1A") return v;
  } catch { /* stockage indisponible */ }
  return "YTD";
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/**
 * Patrimoine : tous les comptes et biens, rangés par enveloppe (ou par classe
 * d'actifs), filtrables par titulaire en vue foyer et par groupe. Remplace les
 * anciennes pages Investissements, Livrets, Crypto et Immobilier.
 */
export function PatrimoinePage() {
  const [params] = useSearchParams();
  const filters = readPatrimoineFilters(params);
  const navigate = useNavigate();
  const { hash } = useLocation();
  const app = useAppData();
  const { isFoyer, members, scope, forgetSummaries } = useScope();
  const write = useWriteProfile();
  const owners = useOwners();
  const phone = useIsPhone();
  const [period, setPeriod] = useState<VarPeriod>(readPeriod);
  const [adding, setAdding] = useState<null | "account" | "property">(null);

  const today = todayLocalIso();
  const qui = isFoyer && members.some((m) => m.id === filters.qui) ? filters.qui : "tous";
  const year = today.slice(0, 4);
  const from = periodStart(period, today, app.history[0]?.date);

  const data: PatrimoineData = {
    accounts: app.accounts,
    entries: app.entries,
    projection: app.projection ?? { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null },
    account_history: app.accountHistory,
    account_returns: app.accountReturns,
    envelope_summaries: app.envelopeSummaries,
    maturities: app.maturities,
    portfolios: app.portfolios,
    properties: app.properties,
    property_updates: app.propertyUpdates,
    loans: app.loans,
    net_worth: app.netWorth ?? { total_savings: 0, total_equity: 0, total: 0, latent_exit_tax: 0, properties: [] },
    history: app.history,
    positions: app.allPositions,
    households: app.households,
    tax_savings: app.taxSavings,
  };
  const ownerOf = (id: string) => (isFoyer ? splitScopedId(id)?.profileId ?? "" : scope.kind === "profile" ? scope.id : app.currentProfile);
  const view = useMemo(
    () => buildPatrimoine(data, { ownerOf, qui, from, to: today }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [app.accounts, app.entries, app.projection, app.accountHistory, app.accountReturns, app.envelopeSummaries, app.maturities,
      app.portfolios, app.properties, app.propertyUpdates, app.loans, app.netWorth, app.history, app.households, app.taxSavings, isFoyer, qui, from, today],
  );

  const go = (f: Partial<PatrimoineFilters>) => navigate(patrimoinePath({ ...filters, qui, ...f }), { replace: true });
  const byClass = filters.par === "classe";
  const groups = byClass ? view.classes : view.groups;
  const shownGroups = !byClass && filters.groupe ? view.groups.filter((g) => g.key === filters.groupe) : groups;
  // Revenus des comptes affichés (titulaire et groupe filtrés).
  const income = useMemo(() => {
    const gs = !byClass && filters.groupe ? view.groups.filter((g) => g.key === filters.groupe) : view.groups;
    const accounts = gs.flatMap((g) => g.lines).flatMap((l) => (l.kind === "account" ? [l.account] : []));
    return incomeByMonth({ accounts, entries: app.entries, dividends: app.dividendsReceived }, lastMonths(today));
  }, [view, byClass, filters.groupe, app.entries, app.dividendsReceived, today]);
  const taxSavingOf = (profileId: string) => {
    for (const s of app.taxSavings) {
      const d = s.per_declarant.find((x) => x.profile_id === profileId);
      if (d) return d;
    }
    return null;
  };

  const who = isFoyer ? `Foyer ${joinNames(members.map((m) => m.name))}` : members[0]?.name ?? owners(app.currentProfile).name;
  const eyebrow = [who, plural(view.accountCount, "compte", "comptes"), view.propertyCount > 0 ? plural(view.propertyCount, "bien", "biens") : null]
    .filter(Boolean)
    .join(" · ");
  const periodLabel = period === "YTD" ? year : period === "1A" ? "12 mois" : period === "3M" ? "3 mois" : "1 mois";
  const empty = app.everLoaded && app.accounts.length === 0 && app.properties.length === 0;
  // Le lien « /patrimoine#projection » (fiche d'un projet) : la carte est dans la page une fois les comptes là.
  useEffect(() => {
    if (hash !== "#projection" || empty) return;
    document.getElementById("projection")?.scrollIntoView?.({ block: "start" });
  }, [hash, empty]);
  const showAddProperty = !byClass && (!filters.groupe || filters.groupe === "immo");

  const addButton = (
    <Button variant="primary" icon="plus" onClick={() => setAdding("account")} disabled={write.blocked}>
      Ajouter un compte
    </Button>
  );
  const addPropertyButton = (
    <Button variant="ghost" icon="plus" onClick={() => (write.canWrite ? setAdding("property") : write.chooseProfile())} disabled={write.blocked}>
      Ajouter un bien
    </Button>
  );
  // IFI : dû par le foyer entier (couple compris) ; une vue partielle le sous-estimerait.
  const coDeclarant = app.households.some((h) => h.declarants.length > 1 && h.declarants.some((d) => d.profile_id === app.currentProfile));
  const ifiShown = view.ifi && (isFoyer ? qui === "tous" : !coDeclarant) ? view.ifi : null;
  const immoFooter = (
    <>
      {addPropertyButton}
      {ifiShown && (
        <span className="pat-ifi">
          IFI {year} estimé <Money value={ifiShown.tax} currency={app.currency} />
        </span>
      )}
    </>
  );

  return (
    <div className="pat-page">
      <PageHeader
        eyebrow={eyebrow}
        title="Patrimoine"
        actions={
          <>
            <Link to="/point" className="btn-secondary ui-btn">
              <Glyph name="refresh" size={18} />
              Faire le point
            </Link>
            {addButton}
          </>
        }
      />

      {empty ? (
        <EmptyState
          icon="layers"
          title="Aucun compte pour l'instant"
          body="Un livret, un PEA, une assurance-vie…"
          action={addButton}
        />
      ) : (
        <>
          <PatrimoineSummary
            total={view.total}
            exitTax={view.exitTax}
            currency={app.currency}
            slices={groups.map((g) => ({
              key: g.key,
              label: phone ? g.short : g.label,
              total: g.total,
              share: g.share,
              href: byClass ? undefined : patrimoinePath({ ...filters, qui, groupe: g.key as PatrimoineFilters["groupe"] }),
            }))}
          />

          <ProjectionCard />

          <div className="pat-filters">
            <div className="pat-filters-left" role="group" aria-label="Filtres">
              {isFoyer && (
                <>
                  <button type="button" className="pat-fchip" aria-pressed={qui === "tous"} onClick={() => go({ qui: "tous" })}>Tous</button>
                  {members.map((m) => (
                    <button key={m.id} type="button" className="pat-fchip" aria-pressed={qui === m.id} onClick={() => go({ qui: m.id })}>
                      <Avatar name={m.name} size={22} variant={owners(m.id).variant} />
                      {m.name}
                    </button>
                  ))}
                </>
              )}
              {filters.groupe && !byClass && (
                <button type="button" className="pat-fchip on" onClick={() => go({ groupe: null })} aria-label={`Retirer le filtre ${GROUP_META[filters.groupe].label}`}>
                  {GROUP_META[filters.groupe].label}
                  <Glyph name="x" size={16} />
                </button>
              )}
            </div>
            <div className="pat-filters-right">
              {!byClass && !phone && (
                <Segmented<VarPeriod>
                  label="Période de la variation"
                  value={period}
                  onChange={(p) => {
                    setPeriod(p);
                    try { localStorage.setItem(PERIOD_KEY, p); } catch { /* préférence locale */ }
                  }}
                  options={[
                    { value: "1M", label: "1M" },
                    { value: "3M", label: "3M" },
                    { value: "YTD", label: year },
                    { value: "1A", label: "1A" },
                  ]}
                />
              )}
              <Segmented
                variant="ui"
                label="Regrouper"
                block={phone}
                value={filters.par}
                onChange={(par) => go({ par, groupe: null })}
                options={[
                  { value: "enveloppe", label: phone ? "Enveloppes" : "Par enveloppe" },
                  { value: "classe", label: phone ? "Classes d'actifs" : "Par classe d'actifs" },
                ]}
              />
            </div>
          </div>

          {shownGroups.length === 0 && (
            <EmptyState compact icon="filter" title="Rien dans ce filtre" action={<Button variant="secondary" onClick={() => go({ groupe: null, qui: "tous" })}>Tout afficher</Button>} />
          )}
          {byClass
            ? view.classes.map((g, i) => <ClassGroupCard key={g.key} group={g} rank={i + 1} currency={app.currency} foyer={isFoyer} />)
            : shownGroups.map((g) => (
                <EnvelopeGroupCard
                  key={g.key}
                  group={g as (typeof view.groups)[number]}
                  rank={view.groups.findIndex((x) => x.key === g.key) + 1}
                  currency={app.currency}
                  foyer={isFoyer}
                  period={periodLabel}
                  year={year}
                  taxSavingOf={taxSavingOf}
                  footer={g.key === "immo" ? immoFooter : undefined}
                />
              ))}
          {showAddProperty && !view.groups.some((g) => g.key === "immo") && (
            <div>{addPropertyButton}</div>
          )}
          <IncomeCard rows={income} currency={app.currency} interestLabel={app.accounts.some((a) => euroFundRate(a) != null) ? "Intérêts" : undefined} />
        </>
      )}

      {adding === "account" && <AccountForm onClose={() => setAdding(null)} />}
      {adding === "property" && <NewPropertySheet onClose={() => setAdding(null)} onCreated={(ids) => { forgetSummaries(ids); void app.reload(); }} />}
    </div>
  );
}
