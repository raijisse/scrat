import type { Account, AllocationTarget, BadgeUnlock, ConfirmedOccurrence, ConfirmItem, DashboardData, Entry, Household, ImportRecord, InsuranceFields, InterestItem, Loan, LoanAdjustment, LoanFields, LoanInsurancePeriod, LoanTarget, MonthlySnapshot, NetWorth, Op, OperationRecord, PaceRule, PlanFields, PlanOccurrence, PlanOverrides, Portfolio, Position, Profile, Projection, Property, PropertyFacts, PropertyOwner, PropertyOwners, PropertySeen, PropertyUpdate, RecurringPlan, SearchResult, ShareLink, SimResult, Project, ProjectFields, ProjectPart, ProjectPartFields, ProjectPin, FinishProjectRequest, WatchItem, PriceAlert, CandleSeries, Subscription, SubscriptionFields, UltimateTarget } from "./types";
import { ApiError } from "./api-error";
import type { ZoneWeight } from "./utils/tickerGeo";

let _apiBase = "";

export function getApiBase(): string {
  return _apiBase;
}

/** Configure the API base URL. Web: stays "" (same-origin). iOS thin-client:
 *  set to the Mac server origin (cross-origin, see CORS layer Ph1). */
export function setApiBase(base: string): void {
  _apiBase = base;
}

/** Pure, testable token resolution. Returns the token and whether the URL
 *  should be cleaned (i.e. the token came from the query string). */
export function resolveToken(search: string, store: Storage): { token: string; stripUrl: boolean } {
  const urlToken = new URLSearchParams(search).get("token");
  if (urlToken) {
    store.setItem("scrat_token", urlToken);
    return { token: urlToken, stripUrl: true };
  }
  return { token: store.getItem("scrat_token") || "", stripUrl: false };
}

const { token: _resolved, stripUrl: _strip } = resolveToken(window.location.search, localStorage);
let _token = _resolved;
if (_strip) {
  // Remove only the token param from the address bar/history; keep any others.
  const params = new URLSearchParams(window.location.search);
  params.delete("token");
  const qs = params.toString() ? "?" + params.toString() : "";
  const clean = window.location.pathname + qs + window.location.hash;
  window.history.replaceState({}, document.title, clean);
}

export function getToken(): string { return _token; }

export function clearToken(): void {
  _token = "";
  localStorage.removeItem("scrat_token");
}

/** Set the bearer token at runtime (iOS thin-client injects the server token
 *  from the saved config; web resolves it from the URL/localStorage at import). */
export function setToken(token: string): void {
  _token = token;
}

function authHeaders(): Record<string, string> {
  return _token ? { "Authorization": `Bearer ${_token}` } : {};
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (res.status === 401) {
    clearToken();
    window.dispatchEvent(new CustomEvent("scrat-unauthorized"));
    throw new Error("Unauthorized");
  }
  if (!res.ok) {
    // The server answers business errors with a user-facing French message
    // (e.g. "Impossible de supprimer le dernier profil"): surface it.
    const detail = typeof res.text === "function" ? await res.text().catch(() => "") : "";
    throw new ApiError(res.status, detail.trim() || `${res.status} ${res.statusText}`);
  }
  return res.json();
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${_apiBase}${path}`, { headers: authHeaders() });
  return handleResponse(res);
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${_apiBase}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(body),
  });
  return handleResponse(res);
}

export function getProfiles(): Promise<Profile[]> {
  return get("/api/profiles");
}

export function addProfile(id: string, name: string, color: string): Promise<Profile> {
  return postJson("/api/profiles", { id, name, color });
}

/** Renames a profile (display name only — the id never changes). */
export function renameProfile(id: string, name: string): Promise<Profile> {
  return fetch(`${_apiBase}/api/profiles/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ name }),
  }).then((r) => handleResponse(r));
}

/** Année de naissance d'un profil ; null l'efface. */
export function setBirthYear(id: string, birthYear: number | null): Promise<Profile> {
  return fetch(`${_apiBase}/api/profiles/${encodeURIComponent(id)}/birth-year`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ birth_year: birthYear }),
  }).then((r) => handleResponse(r));
}

/** Deletes a profile: the server moves its folder to a dated trash
 *  (nothing is erased) and refuses to delete the last profile. */
export function deleteProfile(id: string): Promise<{ deleted: string; trash: string }> {
  return fetch(`${_apiBase}/api/profiles/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authHeaders(),
  }).then((r) => handleResponse(r));
}

/** Whole instance as one versioned JSON object (`format: "scrat-export"`).
 *  Excludes the access code and share links. Owner token only. */
export function exportData(): Promise<unknown> {
  return get("/api/export");
}

/** Restores an export (replaces profiles, data, households). The server
 *  validates it, refuses a file from a newer Scrat or with duplicate ids,
 *  keeps a copy of the previous state in `_backups/`, and lists the
 *  orphans it left out (`dropped`). */
export function importData(
  bundle: unknown,
): Promise<{ profiles: number; backup: string; dropped: { profile: string; kind: string; id: string; date: string }[] }> {
  return postJson("/api/import", bundle);
}

/** Batch of operations (CSV import) in one atomic write; duplicates
 *  (account, date, balance to the cent) are skipped server-side. */
export function importEntries(
  profile: string,
  entries: { accountId: string; date: string; contribution: number; balance: number }[],
): Promise<{ added: number; skipped: number }> {
  return postJson(`/api/entries/${profile}`, {
    entries: entries.map((e) => ({ account_id: e.accountId, date: e.date, contribution: e.contribution, balance: e.balance })),
  });
}

export function getAccounts(profile: string): Promise<Account[]> {
  return get(`/api/accounts/${profile}`);
}

export function getProjection(profile: string): Promise<Projection> {
  return get(`/api/projection/${profile}`);
}

export function getSnapshots(profile: string): Promise<MonthlySnapshot[]> {
  return get(`/api/snapshots/${profile}`);
}

export function getProperties(profile: string): Promise<Property[]> {
  return get(`/api/properties/${profile}`);
}

export function getNetWorth(profile: string): Promise<NetWorth> {
  return get(`/api/net-worth/${profile}`);
}

export function getBadges(profile: string): Promise<Record<string, BadgeUnlock>> {
  return get(`/api/badges/${profile}`);
}

export function getUltimateTarget(profile: string): Promise<UltimateTarget | null> {
  return get(`/api/ultimate-target/${profile}`);
}

export function getCurrency(profile: string): Promise<string> {
  return get(`/api/currency/${profile}`);
}

export function setCurrency(profile: string, currency: string): Promise<string> {
  return postJson(`/api/currency/${profile}`, { currency });
}

export function getAllData(profile: string): Promise<DashboardData> {
  return get(`/api/all/${profile}`);
}

export function addEntry(
  profile: string,
  accountId: string,
  date: string,
  contribution: number,
  balance: number,
  deductible: boolean,
): Promise<Entry> {
  return postJson(`/api/entry/${profile}`, {
    account_id: accountId,
    date,
    contribution,
    balance,
    deductible,
  });
}

export function simulatePerContribution(
  profile: string,
  householdId: string,
  extra: number,
): Promise<SimResult> {
  return get(`/api/simulate-per/${profile}?household_id=${encodeURIComponent(householdId)}&extra=${extra}`);
}

export function addPropertyUpdate(
  profile: string,
  propertyId: string,
  date: string,
  estimatedValue: number,
  crd: number,
): Promise<PropertyUpdate> {
  return postJson(`/api/property-update/${profile}`, {
    property_id: propertyId,
    date,
    estimated_value: estimatedValue,
    crd,
  });
}

export function setYearlyTargets(
  profile: string,
  archiveYear: number,
  targets: { account_id: string; target: number }[],
): Promise<boolean> {
  return postJson(`/api/yearly-targets/${profile}`, {
    archive_year: archiveYear,
    targets,
  });
}

export function setAccountTarget(
  profile: string,
  accountId: string,
  target: number,
): Promise<boolean> {
  return postJson(`/api/account-target/${profile}`, {
    account_id: accountId,
    target,
  });
}

export function setPaceOverride(
  profile: string,
  accountId: string,
  month: string,
  included: boolean,
  rule?: PaceRule,
): Promise<boolean> {
  return postJson(`/api/pace-override/${profile}`, {
    account_id: accountId,
    month,
    included,
    ...(rule ? { rule } : {}),
  });
}

/** Allocation cible du profil (lot D) ; une liste vide l'efface. */
export function setAllocationTargets(profile: string, targets: AllocationTarget[]): Promise<boolean> {
  return postJson(`/api/allocation-targets/${profile}`, { targets });
}

export function setTickerZones(profile: string, ticker: string, zones: ZoneWeight[]): Promise<boolean> {
  return postJson(`/api/ticker-zones/${profile}`, { ticker, zones });
}

/** Alertes vues d'une personne : clé de l'alerte → date « AAAA-MM-JJ ». */
export interface SeenInsightsResponse {
  seen: Record<string, string>;
}

export function getSeenInsights(profile: string): Promise<SeenInsightsResponse> {
  return get(`/api/seen-insights/${profile}`);
}

export function markInsightsSeen(profile: string, add: string[], remove: string[]): Promise<SeenInsightsResponse> {
  return postJson(`/api/seen-insights/${profile}`, { add, remove });
}

export function setAccountEnvelope(
  profile: string,
  accountId: string,
  envelopeType: string,
  openingDate: string | null,
): Promise<boolean> {
  return postJson(`/api/account-envelope/${profile}`, {
    account_id: accountId,
    envelope_type: envelopeType,
    opening_date: openingDate,
  });
}

export function setPositionAssetClass(
  profile: string,
  positionId: string,
  assetClass: string | null,
): Promise<boolean> {
  return postJson(`/api/position-asset-class/${profile}`, {
    position_id: positionId,
    asset_class: assetClass,
  });
}

export function setAccountEuroRate(profile: string, accountId: string, rate: number | null): Promise<boolean> {
  return postJson(`/api/account-euro-rate/${profile}`, { account_id: accountId, rate });
}

export function setAccountForProjects(profile: string, accountId: string, forProjects: boolean | null): Promise<boolean> {
  return postJson(`/api/account-for-projects/${profile}`, { account_id: accountId, for_projects: forProjects });
}

export function setAccountAssetClass(
  profile: string,
  accountId: string,
  assetClass: string | null,
): Promise<boolean> {
  return postJson(`/api/account-asset-class/${profile}`, {
    account_id: accountId,
    asset_class: assetClass,
  });
}

export function setUltimateTarget(
  profile: string,
  amount: number,
  targetDate: string | null,
): Promise<boolean> {
  return postJson<boolean>(`/api/ultimate-target/${profile}`, {
    amount,
    target_date: targetDate,
  });
}

export function setProjectionInterest(
  profile: string,
  enabled: boolean,
  rate: number,
): Promise<boolean> {
  return postJson(`/api/projection-interest/${profile}`, { enabled, rate });
}

export function clearUltimateTarget(profile: string): Promise<boolean> {
  return fetch(`${_apiBase}/api/ultimate-target/${profile}`, {
    method: "DELETE",
    headers: authHeaders(),
  }).then(r => handleResponse(r));
}

export function addPosition(
  profile: string,
  accountId: string,
  ticker: string,
  label: string,
  shares: number,
  avgCost: number,
): Promise<Position> {
  return postJson(`/api/position/${profile}`, {
    account_id: accountId,
    ticker,
    label,
    shares,
    avg_cost: avgCost,
  });
}

export function updatePosition(
  profile: string,
  positionId: string,
  shares: number,
  avgCost: number,
): Promise<boolean> {
  return fetch(`${_apiBase}/api/position/${profile}/${positionId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ shares, avg_cost: avgCost }),
  }).then(r => handleResponse(r));
}

export function deletePosition(
  profile: string,
  positionId: string,
): Promise<boolean> {
  return fetch(`${_apiBase}/api/position/${profile}/${positionId}`, { method: "DELETE", headers: authHeaders() }).then(r => handleResponse(r));
}

export function deleteEntry(
  profile: string,
  entryId: string,
): Promise<boolean> {
  return fetch(`${_apiBase}/api/entry/${profile}/${entryId}`, { method: "DELETE", headers: authHeaders() }).then(r => handleResponse(r));
}

export function deleteAccount(profile: string, accountId: string): Promise<boolean> {
  return fetch(`${_apiBase}/api/account/${profile}/${accountId}`, { method: "DELETE", headers: authHeaders() }).then(r => handleResponse(r));
}

export function addAccount(
  profile: string,
  label: string,
  envelopeType: string,
  initialBalance: number,
  target: number,
  openingDate: string | null,
  totalDeposits: number | null,
): Promise<Account> {
  return postJson(`/api/account/${profile}`, {
    label,
    envelope_type: envelopeType,
    initial_balance: initialBalance,
    target,
    opening_date: openingDate,
    total_deposits: totalDeposits,
  });
}

export function updateAccount(
  profile: string,
  accountId: string,
  label: string,
  envelopeType: string,
  openingDate: string | null,
  initialBalance: number,
  totalDeposits: number | null,
  /** Absent : inchangé côté serveur. */
  abroad?: boolean,
): Promise<boolean> {
  return fetch(`${_apiBase}/api/account/${profile}/${accountId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({
      label,
      envelope_type: envelopeType,
      opening_date: openingDate,
      initial_balance: initialBalance,
      total_deposits: totalDeposits,
      ...(abroad !== undefined && { abroad }),
    }),
  }).then(r => handleResponse(r));
}

export function getPortfolio(
  profile: string,
  accountId: string,
): Promise<Portfolio> {
  return get(`/api/portfolio/${profile}/${accountId}`);
}

export function searchTicker(query: string): Promise<SearchResult[]> {
  return get(`/api/search-ticker?q=${encodeURIComponent(query)}`);
}

export function getIsin(ticker: string): Promise<string | null> {
  return get(`/api/isin?ticker=${encodeURIComponent(ticker)}`);
}

/** Une copie du bien chez chaque propriétaire (le profil en fait partie) ; rend la sienne. */
/** Date d'achat et usage du corps d'un bien : absents = inchangés, null = effacés. */
function factsBody(facts: PropertyFacts = {}): Record<string, unknown> {
  return {
    ...(facts.purchaseDate !== undefined && { purchase_date: facts.purchaseDate }),
    ...(facts.usage !== undefined && { usage: facts.usage }),
  };
}

export function addProperty(profile: string, label: string, purchasePrice: number, owners: PropertyOwner[], facts?: PropertyFacts): Promise<Property> {
  return postJson(`/api/property/${profile}`, { label, purchase_price: purchasePrice, owners, ...factsBody(facts) });
}

export function getPropertyOwners(profile: string, propertyId: string): Promise<PropertyOwners> {
  return get(`/api/property/${profile}/${encodeURIComponent(propertyId)}`);
}

/** Rend la copie du profil, null s'il n'est plus propriétaire. */
export function updateProperty(
  profile: string,
  propertyId: string,
  label: string,
  purchasePrice: number,
  owners: PropertyOwner[],
  seen: PropertySeen,
  detach = false,
  facts?: PropertyFacts,
): Promise<Property | null> {
  return sendJson("PUT", `/api/property/${profile}/${encodeURIComponent(propertyId)}`, {
    label, purchase_price: purchasePrice, owners, seen, detach, ...factsBody(facts),
  });
}

/** Un lot d'opérations en une écriture (tout ou rien) ; rend les opérations créées. */
export function applyOperation(
  profile: string,
  ops: Op[],
  replaces: string[],
  expectedCash: number | null,
  /** Échéances confirmées d'abord, dans la même écriture (Faire le point). */
  confirms: ConfirmItem[] = [],
): Promise<OperationRecord[]> {
  return postJson(`/api/operation/${profile}`, { ops, replaces, expected_cash: expectedCash, ...(confirms.length ? { confirms } : {}) });
}

/** Modifie une opération : défaite puis rejouée sous le même id, en une écriture. */
export function updateOperation(
  profile: string,
  operationId: string,
  op: Op,
  expectedCash: number | null,
): Promise<OperationRecord> {
  return fetch(`${_apiBase}/api/operation/${profile}/${encodeURIComponent(operationId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ op, expected_cash: expectedCash }),
  }).then((r) => handleResponse(r));
}

/** Supprime une opération et tout ce qu'elle a fait. */
export function deleteOperation(profile: string, operationId: string): Promise<boolean> {
  return fetch(`${_apiBase}/api/operation/${profile}/${encodeURIComponent(operationId)}`, {
    method: "DELETE",
    headers: authHeaders(),
  }).then((r) => handleResponse(r));
}

function sendJson<T>(method: "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  return fetch(`${_apiBase}${path}`, {
    method,
    headers: body === undefined ? authHeaders() : { "Content-Type": "application/json", ...authHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).then((r) => handleResponse(r));
}

// ─── Prêts : une écriture par geste ; un bien commun a une copie du prêt par
// profil (même id), que le serveur tient à jour ensemble. ─────────────────────

/** Crée le prêt dans chaque bien visé (un par profil propriétaire), avec ses assurances de départ. */
export function addLoan(profile: string, loan: LoanFields, targets: LoanTarget[], insurance: InsuranceFields[]): Promise<Loan> {
  return postJson(`/api/loan/${profile}`, { loan, targets, insurance });
}

export function updateLoan(profile: string, loanId: string, loan: LoanFields): Promise<Loan> {
  return sendJson("PUT", `/api/loan/${profile}/${encodeURIComponent(loanId)}`, { loan });
}

/** Supprime le prêt, ses corrections et ses assurances. */
export function deleteLoan(profile: string, loanId: string): Promise<boolean> {
  return sendJson("DELETE", `/api/loan/${profile}/${encodeURIComponent(loanId)}`);
}

/** Restant dû lu sur un relevé de la banque : l'échéancier est recalé à partir de sa date. */
export function addLoanAdjustment(profile: string, loanId: string, date: string, outstanding: number): Promise<LoanAdjustment> {
  return postJson(`/api/loan-adjustment/${profile}`, { loan_id: loanId, date, outstanding });
}

export function deleteLoanAdjustment(profile: string, adjustmentId: string): Promise<boolean> {
  return sendJson("DELETE", `/api/loan-adjustment/${profile}/${encodeURIComponent(adjustmentId)}`);
}

/** Nouvelle période d'assurance (changement d'assureur à sa date d'effet). */
export function addLoanInsurance(profile: string, loanId: string, period: InsuranceFields): Promise<LoanInsurancePeriod> {
  return postJson(`/api/loan-insurance/${profile}`, { loan_id: loanId, ...period });
}

export function updateLoanInsurance(profile: string, periodId: string, period: InsuranceFields): Promise<LoanInsurancePeriod> {
  return sendJson("PUT", `/api/loan-insurance/${profile}/${encodeURIComponent(periodId)}`, period);
}

export function deleteLoanInsurance(profile: string, periodId: string): Promise<boolean> {
  return sendJson("DELETE", `/api/loan-insurance/${profile}/${encodeURIComponent(periodId)}`);
}

// ─── Projets et réserve de précaution ───────────────────────────────────────

export function addProject(profile: string, project: ProjectFields): Promise<Project> {
  return postJson(`/api/projects/${profile}`, project);
}

export function updateProject(profile: string, id: string, project: ProjectFields): Promise<Project> {
  return sendJson("PUT", `/api/projects/${profile}/${encodeURIComponent(id)}`, project);
}

export function deleteProject(profile: string, id: string): Promise<boolean> {
  return sendJson("DELETE", `/api/projects/${profile}/${encodeURIComponent(id)}`);
}

/** Rend la réserve enregistrée, au centime. */
export function setProjectReserve(profile: string, amount: number): Promise<number> {
  return sendJson("PUT", `/api/project-reserve/${profile}`, { amount });
}

/** Épingle un projet (ou retire l'épingle avec `null`). Rend l'épingle enregistrée. */
export function setPinnedProject(profile: string, pin: ProjectPin | null): Promise<ProjectPin | null> {
  return sendJson("PUT", `/api/pinned-project/${profile}`, { pin });
}

/** Remplace ce que `profile` met de côté, sur ses comptes, pour le projet
 *  `projectId` de `projectProfile`. Rend les parts enregistrées. */
export function setProjectParts(profile: string, projectProfile: string, projectId: string, parts: ProjectPartFields[]): Promise<ProjectPart[]> {
  return sendJson(
    "PUT",
    `/api/project-parts/${profile}/${encodeURIComponent(projectProfile)}/${encodeURIComponent(projectId)}`,
    { parts },
  );
}

// ─── Marchés ──────────────────────────────────────────────────────────────────

export function followStock(profile: string, ticker: string, label: string): Promise<WatchItem> {
  return postJson(`/api/watchlist/${profile}`, { ticker, label });
}

export function unfollowStock(profile: string, ticker: string): Promise<boolean> {
  return sendJson("DELETE", `/api/watchlist/${profile}/${encodeURIComponent(ticker)}`);
}

export function setPriceAlert(profile: string, ticker: string, direction: PriceAlert["direction"], price: number): Promise<PriceAlert> {
  return sendJson("PUT", `/api/price-alerts/${profile}/${encodeURIComponent(ticker)}`, { direction, price });
}

export function deletePriceAlert(profile: string, ticker: string): Promise<boolean> {
  return sendJson("DELETE", `/api/price-alerts/${profile}/${encodeURIComponent(ticker)}`);
}

export function getCandles(ticker: string): Promise<CandleSeries> {
  return get(`/api/candles?ticker=${encodeURIComponent(ticker)}`);
}

/** « C'est fait ? » : dépensé (retraits) ou conservé. */
export function finishProject(profile: string, id: string, request: FinishProjectRequest): Promise<Project> {
  return postJson(`/api/projects/${profile}/${encodeURIComponent(id)}/finish`, request);
}

// ─── Abonnements de consommation ─────────────────────────────────────────────

export function addSubscription(profile: string, subscription: SubscriptionFields): Promise<Subscription> {
  return postJson(`/api/subscriptions/${profile}`, subscription);
}

export function updateSubscription(profile: string, id: string, subscription: SubscriptionFields): Promise<Subscription> {
  return sendJson("PUT", `/api/subscriptions/${profile}/${encodeURIComponent(id)}`, subscription);
}

export function deleteSubscription(profile: string, id: string): Promise<boolean> {
  return sendJson("DELETE", `/api/subscriptions/${profile}/${encodeURIComponent(id)}`);
}

// ─── Versements programmés : une écriture par geste ──────────────────────────

export function addPlan(profile: string, plan: PlanFields): Promise<RecurringPlan> {
  return postJson(`/api/plans/${profile}`, plan);
}

export function updatePlan(profile: string, planId: string, plan: PlanFields): Promise<RecurringPlan> {
  return sendJson("PUT", `/api/plans/${profile}/${encodeURIComponent(planId)}`, plan);
}

/** Supprime le plan et ses échéances enregistrées ; ses opérations restent. */
export function deletePlan(profile: string, planId: string): Promise<boolean> {
  return sendJson("DELETE", `/api/plans/${profile}/${encodeURIComponent(planId)}`);
}

/** L'opération proposée (corrigée par `overrides`) et l'échéance, en une écriture. */
export function confirmPlanOccurrence(
  profile: string, planId: string, date: string, overrides: PlanOverrides | null,
): Promise<ConfirmedOccurrence> {
  return postJson(`/api/plans/${profile}/${encodeURIComponent(planId)}/confirm`, { date, ...(overrides ? { overrides } : {}) });
}

/** « Pas cette fois » : l'échéance est enregistrée comme passée. */
export function skipPlanOccurrence(profile: string, planId: string, date: string): Promise<PlanOccurrence> {
  return postJson(`/api/plans/${profile}/${encodeURIComponent(planId)}/skip`, { date });
}

/** « Annuler » après « Pas cette fois » : l'échéance redevient due. */
export function unskipPlanOccurrence(profile: string, planId: string, date: string): Promise<boolean> {
  return postJson(`/api/plans/${profile}/${encodeURIComponent(planId)}/unskip`, { date });
}

/** « Tout confirmer » : les échéances en une écriture, tout ou rien. */
export function confirmPlanOccurrences(profile: string, items: ConfirmItem[], interest: InterestItem[] = []): Promise<ConfirmedOccurrence[]> {
  return postJson(`/api/plan-confirmations/${profile}`, { items, ...(interest.length ? { interest } : {}) });
}

export function setHousehold(household: Household): Promise<boolean> {
  return postJson(`/api/household`, { household });
}

export function deleteHousehold(householdId: string): Promise<boolean> {
  return fetch(`${_apiBase}/api/household/${householdId}`, { method: "DELETE", headers: authHeaders() }).then(r => handleResponse(r));
}

/** Qui appelle : `{ owner, profile_ids, household_id }` (GET /api/whoami). */
export function whoami(): Promise<unknown> {
  return get("/api/whoami");
}

/** Nouveau lien de partage en lecture seule : un profil OU un foyer.
 *  `expiresAt` en RFC 3339 ; null = sans expiration. Propriétaire seulement. */
export function createShare(
  label: string,
  profileId: string | null,
  householdId: string | null,
  expiresAt: string | null,
  kind?: "read" | "agent",
): Promise<ShareLink> {
  return postJson("/api/shares", {
    label,
    profile_id: profileId,
    household_id: householdId,
    expires_at: expiresAt,
    ...(kind ? { kind } : {}),
  });
}

export function listShares(): Promise<ShareLink[]> {
  return get("/api/shares");
}

export function listImports(profile: string): Promise<ImportRecord[]> {
  return get(`/api/imports/${encodeURIComponent(profile)}`);
}

/** Annule un import ; un refus revient en erreur HTTP (message français). */
export function undoImport(profile: string, id: string): Promise<ImportRecord> {
  return postJson(`/api/imports/${encodeURIComponent(profile)}/${encodeURIComponent(id)}/undo`, {});
}

/** Révoque un lien (204 sans corps). */
export async function revokeShare(id: string): Promise<boolean> {
  const res = await fetch(`${_apiBase}/api/shares/${encodeURIComponent(id)}`, { method: "DELETE", headers: authHeaders() });
  if (res.status === 204) return true;
  return handleResponse(res);
}
