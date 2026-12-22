import type {
  AllocationTarget, AssetClass, ConfirmItem, EnvelopeType, Household, InsuranceFields, InterestItem, LoanFields, LoanTarget, Op,
  PaceRule, PlanFields, PlanOverrides, PropertyFacts, PropertyOwner, PropertySeen, ProjectFields, SubscriptionFields,
  FinishProjectRequest, ProjectPartFields, ProjectPin, PriceAlert,
} from "./types";
import type { ZoneWeight } from "./utils/tickerGeo";

/**
 * Typed manifest of every command the front can `invoke` (see web-invoke.ts).
 * Every client — browser, macOS app, iPhone — goes through this map to HTTP.
 * Mapping a command → its args type here makes an unhandled command a
 * *compile* error in web-invoke's handler map, instead of a silent runtime
 * no-op (how `deductible` and `simulate_per_contribution` once shipped broken
 * on mobile/PWA).
 *
 * src/__tests__/command-wiring.test.ts invokes each command and checks that
 * its requests match a route of `build_router` (web_server.rs). The durable
 * offline cache (`offline_cache_*`) is the only Tauri command and is not
 * listed here (src/utils/offlineCache.ts calls it directly).
 *
 * Args only; result typing is intentionally out of scope (see task note).
 */
export interface CommandMap {
  // profiles — get/set_current_profile are LOCAL (closure state, no HTTP call)
  get_profiles: undefined;
  get_current_profile: undefined;
  set_current_profile: { profileId: string };
  add_profile: { id: string; name: string; color: string };
  /** Display name only — the id never changes. */
  rename_profile: { profileId: string; name: string };
  /** Année de naissance (Réglages › Profils) ; null l'efface. */
  set_birth_year: { profileId: string; birthYear: number | null };
  /** Server moves the folder to a dated trash; refuses the last profile. */
  delete_profile: { profileId: string };

  // dashboard
  get_all_data: { profileId?: string } | undefined;

  // data portability (Réglages › Données)
  /** Whole instance as one versioned JSON (no access code, no share links). */
  export_data: undefined;
  /** Full restore of an export; the server keeps a copy of the previous state. */
  import_data: { bundle: unknown };
  /** CSV import: batch of operations for the current profile, one write. */
  import_entries: { entries: { accountId: string; date: string; contribution: number; balance: number }[] };

  // accounts / entries
  add_entry: {
    accountId: string;
    date: string;
    contribution: number;
    balance: number;
    /** Versement PER déductible — defaults to false when omitted. */
    deductible?: boolean;
  };
  delete_entry: { entryId: string };
  /** `profileId` : le titulaire en vue foyer ; le profil courant sinon. */
  delete_account: { profileId?: string; accountId: string };
  add_account: {
    /** Le titulaire (vue foyer) ; sinon le profil ouvert. */
    profileId?: string;
    label: string;
    envelopeType: EnvelopeType;
    initialBalance: number;
    target: number;
    openingDate?: string | null;
    totalDeposits?: number | null;
  };
  update_account: {
    profileId?: string;
    accountId: string;
    label: string;
    envelopeType: EnvelopeType;
    openingDate?: string | null;
    initialBalance: number;
    totalDeposits?: number | null;
    /** Compte hors de France (3916) ; absent : inchangé. */
    abroad?: boolean;
  };
  /** profileId : le titulaire (vue foyer) ; sinon le profil ouvert. */
  set_account_target: { profileId?: string; accountId: string; target: number };
  /** profileId : le titulaire (vue foyer) ; sinon le profil ouvert. */
  set_projection_interest: { profileId?: string; enabled: boolean; rate: number };
  /** `rule` : choix fait à la main sur un mois repéré (chaque mois, chaque année, une fois). */
  set_pace_override: { profileId?: string; accountId: string; month: string; included: boolean; rule?: PaceRule };
  /** Allocation cible du profil, remplacée en entier ; `targets: []` l'efface. */
  set_allocation_targets: { profileId?: string; targets: AllocationTarget[] };
  /** Zones d'un ticker pour le profil ; `zones: []` les efface (table par défaut). */
  set_ticker_zones: { profileId?: string; ticker: string; zones: ZoneWeight[] };
  /** Alertes « À surveiller » déjà ouvertes par une personne : clé → date. */
  get_seen_insights: { profileId: string };
  /** Ajoute ou retire des alertes vues ; rend la liste à jour. */
  mark_insights_seen: { profileId: string; add?: string[]; remove?: string[] };
  set_yearly_targets: {
    archiveYear: number;
    targets: { account_id: string; target: number }[];
  };
  set_currency: { currency: string };
  set_account_envelope: {
    accountId: string;
    envelopeType: EnvelopeType;
    openingDate?: string | null;
  };
  set_account_asset_class: { profileId?: string; accountId: string; assetClass?: AssetClass | null };
  /** Taux annuel du fonds euros d'une AV ou d'un PER, en décimal ; null : aucun. */
  set_account_euro_rate: { profileId?: string; accountId: string; rate: number | null };
  /** L'argent du compte sert aux projets ; null : selon son type (un PER non). */
  set_account_for_projects: { profileId?: string; accountId: string; forProjects: boolean | null };

  // properties : un bien commun = une copie par propriétaire, reliées par le
  // libellé normalisé ; le serveur tient toutes les copies en une écriture.
  add_property: { label: string; purchasePrice: number; owners: PropertyOwner[] } & PropertyFacts;
  /** Copies du bien (quote-parts) et profils qui peuvent en être propriétaires. */
  get_property_owners: { profileId?: string; propertyId: string };
  /** Libellé et prix dans chaque copie s'ils changent ; un propriétaire ajouté reçoit une copie
   *  complète, un retiré perd la sienne. Rend la copie du profil, ou null. `seen` périmé → 409.
   *  `detach` : « ce n'est pas le même bien », seule la copie du profil est renommée. */
  update_property: {
    profileId?: string; propertyId: string; label: string; purchasePrice: number; owners: PropertyOwner[]; seen: PropertySeen; detach?: boolean;
  } & PropertyFacts;
  add_property_update: {
    propertyId: string;
    date: string;
    estimatedValue: number;
    crd: number;
  };

  // badges (kept for parity — /badges is currently redirected on web, unused)
  get_badges: undefined;
  unlock_badge: { badgeId: string; date: string };
  set_ultimate_target: { amount: number; targetDate?: string | null };
  clear_ultimate_target: undefined;

  // portfolio
  add_position: {
    accountId: string;
    ticker: string;
    label: string;
    shares: number;
    avgCost: number;
  };
  update_position: { positionId: string; shares: number; avgCost: number };
  set_position_asset_class: { positionId: string; assetClass?: AssetClass | null };
  delete_position: { positionId: string };
  get_portfolio: { accountId: string };
  search_ticker: { query: string };
  /** ISIN d'une ligne (porté par le ticker, sinon Euronext) ; null si inconnu. */
  get_isin: { ticker: string };

  // opérations atomiques : un geste = une requête, soldes calculés par le
  // serveur. `profileId` : le titulaire (vue foyer) ; profil courant sinon.
  /** `replaces` : opérations défaites dans la même écriture (étape refaite).
   *  `expectedCash` : espèces vues par le client ; périmées → 409. */
  /** `confirms` : échéances du même profil confirmées d'abord, dans la même écriture (Faire le point). */
  apply_operation: { profileId?: string; ops: Op[]; replaces?: string[]; expectedCash?: number | null; confirms?: ConfirmItem[] };
  update_operation: { profileId?: string; operationId: string; op: Op; expectedCash?: number | null };
  delete_operation: { profileId?: string; operationId: string };

  // prêts : une écriture par geste. `targets` : le bien financé dans chaque
  // profil propriétaire (bien commun) ; ensuite le serveur suit toutes les
  // copies du prêt. `profileId` : comme les opérations.
  add_loan: { profileId?: string; loan: LoanFields; targets: LoanTarget[]; insurance?: InsuranceFields[] };
  update_loan: { profileId?: string; loanId: string; loan: LoanFields };
  delete_loan: { profileId?: string; loanId: string };
  /** Restant dû constaté (date passée) : l'échéancier est recalé à partir de là. */
  add_loan_adjustment: { profileId?: string; loanId: string; date: string; outstanding: number };
  delete_loan_adjustment: { profileId?: string; adjustmentId: string };
  /** Changement d'assurance : une nouvelle période datée. */
  add_loan_insurance: { profileId?: string; loanId: string; period: InsuranceFields };
  update_loan_insurance: { profileId?: string; periodId: string; period: InsuranceFields };
  delete_loan_insurance: { profileId?: string; periodId: string };

  // versements programmés : une écriture par geste. Une échéance n'est
  // enregistrée que confirmée (l'opération et l'échéance ensemble) ou passée.
  add_plan: { profileId?: string; plan: PlanFields };
  update_plan: { profileId?: string; planId: string; plan: PlanFields };
  delete_plan: { profileId?: string; planId: string };
  confirm_plan_occurrence: { profileId?: string; planId: string; date: string; overrides?: PlanOverrides };
  skip_plan_occurrence: { profileId?: string; planId: string; date: string };
  /** « Annuler » après « Pas cette fois » : l'échéance redevient due. */
  unskip_plan_occurrence: { profileId?: string; planId: string; date: string };
  /** « Tout confirmer » : une requête, tout ou rien (foyer : `items[].profile_id`). */
  /** `interest` : intérêts de fin d'année des livrets, dans la même écriture (S2). */
  confirm_plan_occurrences: { profileId?: string; items: ConfirmItem[]; interest?: InterestItem[] };

  // abonnements de consommation : rangés dans le profil qui les saisit.
  add_subscription: { profileId?: string; subscription: SubscriptionFields };
  update_subscription: { profileId?: string; subscriptionId: string; subscription: SubscriptionFields };
  delete_subscription: { profileId?: string; subscriptionId: string };

  // projets et réserve de précaution : rangés dans le profil qui les saisit.
  add_project: { profileId?: string; project: ProjectFields };
  update_project: { profileId?: string; projectId: string; project: ProjectFields };
  delete_project: { profileId?: string; projectId: string };
  set_project_reserve: { profileId?: string; amount: number };
  set_pinned_project: { profileId?: string; pin: ProjectPin | null };
  set_project_parts: { profileId?: string; projectProfileId: string; projectId: string; parts: ProjectPartFields[] };
  finish_project: { profileId?: string; projectId: string; request: FinishProjectRequest };
  follow_stock: { profileId?: string; ticker: string; label: string };
  unfollow_stock: { profileId?: string; ticker: string };
  set_price_alert: { profileId?: string; ticker: string; direction: PriceAlert["direction"]; price: number };
  delete_price_alert: { profileId?: string; ticker: string };
  get_candles: { ticker: string };

  // tax / households
  set_household: { household: Household };
  delete_household: { householdId: string };
  simulate_per_contribution: { householdId: string; extra: number };

  // accès et liens de partage (Réglages › Partage)
  /** Propriétaire, ou lien de partage avec son périmètre. */
  whoami: undefined;
  /** Exactement une cible : un profil OU un foyer. expiresAt en RFC 3339. */
  create_share: { label: string; profileId?: string | null; householdId?: string | null; expiresAt?: string | null; kind?: "read" | "agent" };
  list_shares: undefined;
  revoke_share: { id: string };
  list_imports: { profileId?: string } | undefined;
  undo_import: { id: string; profileId?: string };
}

export type WebCommand = keyof CommandMap;

/** Runtime mirror of `keyof CommandMap`, for code that needs the command set
 *  as a value (e.g. the Rust ↔ web drift test — types have no runtime
 *  representation, `keyof CommandMap` can't be iterated at runtime).
 *
 *  Kept in sync with CommandMap by construction: `satisfies` below rejects
 *  any entry that isn't a real CommandMap key, and the assertion further
 *  down rejects a CommandMap key that's missing from this array. Both
 *  directions must hold for this file to compile. */
export const WEB_COMMANDS = [
  "get_profiles",
  "get_current_profile",
  "set_current_profile",
  "add_profile",
  "rename_profile",
  "set_birth_year",
  "delete_profile",
  "get_all_data",
  "export_data",
  "import_data",
  "import_entries",
  "add_entry",
  "delete_entry",
  "delete_account",
  "add_account",
  "update_account",
  "set_account_target",
  "set_projection_interest",
  "set_pace_override",
  "set_allocation_targets",
  "set_ticker_zones",
  "get_seen_insights",
  "mark_insights_seen",
  "set_yearly_targets",
  "set_currency",
  "set_account_envelope",
  "set_account_asset_class",
  "set_account_euro_rate",
  "set_account_for_projects",
  "add_property",
  "get_property_owners",
  "update_property",
  "add_property_update",
  "get_badges",
  "unlock_badge",
  "set_ultimate_target",
  "clear_ultimate_target",
  "add_position",
  "update_position",
  "set_position_asset_class",
  "delete_position",
  "get_portfolio",
  "search_ticker",
  "get_isin",
  "apply_operation",
  "update_operation",
  "delete_operation",
  "add_loan",
  "update_loan",
  "delete_loan",
  "add_loan_adjustment",
  "delete_loan_adjustment",
  "add_loan_insurance",
  "update_loan_insurance",
  "delete_loan_insurance",
  "add_plan",
  "update_plan",
  "delete_plan",
  "confirm_plan_occurrence",
  "skip_plan_occurrence",
  "unskip_plan_occurrence",
  "confirm_plan_occurrences",
  "add_subscription",
  "update_subscription",
  "delete_subscription",
  "add_project",
  "update_project",
  "delete_project",
  "set_project_reserve",
  "set_pinned_project",
  "set_project_parts",
  "finish_project",
  "follow_stock",
  "unfollow_stock",
  "set_price_alert",
  "delete_price_alert",
  "get_candles",
  "set_household",
  "delete_household",
  "simulate_per_contribution",
  "whoami",
  "create_share",
  "list_shares",
  "revoke_share",
  "list_imports",
  "undo_import",
] as const satisfies readonly WebCommand[];

// Compile-time-only check: every key of CommandMap must appear in
// WEB_COMMANDS. If a command is added to the interface above and forgotten
// here, `Exclude<WebCommand, ...>` resolves to a non-never (literal string)
// type and this assignment fails to type-check.
type MissingFromWebCommands = Exclude<WebCommand, (typeof WEB_COMMANDS)[number]>;
// Exported (not just declared) so `noUnusedLocals` doesn't flag it — its only
// purpose is to fail `tsc` if the exhaustiveness invariant above is broken.
export const _assertNoCommandMissingFromWebCommands: MissingFromWebCommands extends never ? true : never = true;
