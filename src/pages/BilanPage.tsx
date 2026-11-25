import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { joinNames, useScope } from "../ScopeContext";
import { invoke } from "../invoke-adapter";
import type { DashboardData } from "../types";
import { todayLocalIso } from "../utils/dates";
import { bilanYears, computeBilan, isEmptyBilan, perTaxSaving, type BilanData } from "../utils/bilan";
import { BilanStories, type StoryCard } from "../components/bilan/BilanStories";
import { bilanCards, type BilanPerson } from "../components/bilan/BilanCards";

/**
 * #/bilan/:annee — le bilan de l'année, en cartes qui se suivent (façon
 * Wrapped). Proposé par le point de janvier, relisible toute l'année par son
 * adresse. Vue profil : le profil ; vue foyer : chacun, puis ensemble. Rien
 * n'est stocké : tout se relit dans les données du périmètre.
 */
export function BilanPage() {
  const { annee = "" } = useParams();
  const year = /^\d{4}$/.test(annee) ? Number(annee) : NaN;
  const app = useAppData();
  const { isFoyer, members, household, scope } = useScope();
  const navigate = useNavigate();
  const location = useLocation();
  const fromApp = location.key !== "default";
  const today = useMemo(() => todayLocalIso(), []);
  const [replay, setReplay] = useState(0);

  const close = useCallback(() => {
    if (fromApp) navigate(-1);
    else navigate("/", { replace: true });
  }, [fromApp, navigate]);

  const data: BilanData = useMemo(
    () => ({
      accounts: app.accounts,
      entries: app.entries,
      history: app.history,
      account_history: app.accountHistory,
      properties: app.properties,
      property_updates: app.propertyUpdates,
      loans: app.loans,
      dividends_received: app.dividendsReceived,
      envelope_summaries: app.envelopeSummaries,
    }),
    [app.accounts, app.entries, app.history, app.accountHistory, app.properties, app.propertyUpdates, app.loans, app.dividendsReceived, app.envelopeSummaries],
  );

  // Foyer : chaque membre relu tel quel (ids non préfixés), pour « chacun ».
  const memberIds = isFoyer ? members.map((m) => m.id) : [];
  const members_ = useMembersData(memberIds);

  const bilan = useMemo(() => (app.everLoaded && Number.isFinite(year) ? computeBilan(data, year, today) : null), [app.everLoaded, data, year, today]);
  const people: BilanPerson[] = useMemo(
    () =>
      isFoyer && members_
        ? members.map((m, rank) => ({ id: m.id, name: m.name, rank, bilan: members_[m.id] ? computeBilan(members_[m.id], year, today) : null }))
        : [],
    [isFoyer, members, members_, year, today],
  );
  const years = useMemo(() => bilanYears(app.history, today).filter((y) => y !== year), [app.history, today, year]);

  const scopeName = isFoyer
    ? household?.label || joinNames(members.map((m) => m.name))
    : app.profiles.find((p) => p.id === (scope.kind === "profile" ? scope.id : app.currentProfile))?.name ?? "";
  const title = Number.isFinite(year) ? `Bilan ${year}` : "Bilan";
  const ready = app.everLoaded && (!isFoyer || members_ !== null);
  const toYear = (y: number) => navigate(`/bilan/${y}`, { replace: true });

  let cards: StoryCard[];
  if (!ready) {
    cards = [{ key: "loading", label: "Chargement", render: () => <p className="bl-status" role="status">Chargement…</p> }];
  } else if (!bilan || isEmptyBilan(bilan)) {
    cards = [emptyCard(title, years, toYear, close)];
  } else {
    cards = bilanCards({
      year, bilan, scopeName, people, currency: app.currency,
      names: (id) => app.profiles.find((p) => p.id === id)?.name ?? id,
      perSaving: perTaxSaving(bilan, app.accounts, app.households, app.taxSavings, scope.kind === "profile" ? scope.id : null),
      years, onReplay: () => setReplay((n) => n + 1), onClose: close, onYear: toYear,
    });
  }

  const scopeKey = scope.kind === "foyer" ? `foyer:${scope.householdId}` : `profil:${scope.id}`;
  return <BilanStories key={`${year}|${scopeKey}|${ready}|${replay}`} title={title} cards={cards} onClose={close} />;
}

/** Aucune donnée pour cette année : une carte, les années qui existent. */
function emptyCard(title: string, years: number[], onYear: (y: number) => void, onClose: () => void): StoryCard {
  return {
    key: "empty",
    label: title,
    tone: "bl-tone-cover",
    render: () => (
      <>
        <div className="bl-top">
          <div className="label-micro bl-eyebrow">{title}</div>
          <h2 className="bl-title">Pas de données pour cette année</h2>
        </div>
        <div className="bl-mid">
          {years.length > 0 && (
            <div className="bl-years">
              {years.map((y) => (
                <button key={y} type="button" className="bl-year-chip num" onClick={() => onYear(y)}>
                  {y}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="bl-foot">
          <button type="button" className="btn-primary ui-btn ui-btn--lg ui-btn--block" onClick={onClose}>
            Fermer
          </button>
        </div>
      </>
    ),
  };
}

/**
 * Données brutes de chaque membre (get_all_data par profil), comme le récap
 * du point (useMemberData) ; null tant que la lecture n'est pas finie, pour
 * ne pas insérer les cartes « chacun » sous les yeux. Un membre illisible est
 * absent (sa carte n'est pas montrée).
 */
const NO_MEMBERS: Record<string, DashboardData> = {};

function useMembersData(ids: string[]): Record<string, DashboardData> | null {
  const key = ids.join("|");
  const [state, setState] = useState<{ key: string; data: Record<string, DashboardData> } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void Promise.allSettled(
      key.split("|").map((id) => invoke<DashboardData>("get_all_data", { profileId: id }).then((d) => [id, d] as const)),
    ).then((rs) => {
      if (live) setState({ key, data: Object.fromEntries(rs.flatMap((r) => (r.status === "fulfilled" && r.value[1] ? [r.value] : []))) });
    });
    return () => {
      live = false;
    };
  }, [key]);
  if (!key) return NO_MEMBERS;
  return state?.key === key ? state.data : null;
}
