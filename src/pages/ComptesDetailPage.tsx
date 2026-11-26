import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { invoke } from "../invoke-adapter";
import {
  Avatar, Button, Card, Chip, EmptyState, Glyph, IconButton, KpiStrip, Money, PageHeader, Sheet, Tabs, useToast, type Kpi,
} from "../components/ui";
import { patrimoinePath, readAccountTab, type AccountTab } from "../components/shell/routes";
import { AccountEditModal, type AccountEditFocus } from "../components/AccountEditModal";
import { DeleteAccountModal } from "../components/DeleteAccountModal";
import { GeoDonut } from "../components/GeoDonut";
import { GeoMap } from "../components/GeoMap";
import { GeoZoneEditor } from "../components/GeoZoneEditor";
import { GROUP_META, groupOf } from "../components/patrimoine/patrimoineModel";
import { useOwners } from "../components/patrimoine/AccountCells";
import { fiscalPlan, taxCardTitle } from "../components/patrimoine/fiscal";
import { EvolutionCard, GoalCard, monthYear, OperationsCard, PositionsCard, TaxCard, type EvoPeriod } from "../components/patrimoine/AccountCards";
import { AccountAnatomy } from "../components/patrimoine/AccountAnatomy";
import { IncomeCard } from "../components/patrimoine/IncomeCard";
import { PlansCard } from "../components/patrimoine/PlansCard";
import { PlanSheet } from "../components/patrimoine/PlanSheet";
import { OperationSheet, tabOfOperation, type OpTab } from "../components/patrimoine/OperationSheet";
import { GoalSheet, OperationDetailSheet, PositionSheet, UpdateBalanceSheet } from "../components/patrimoine/AccountSheets";
import { lastAnchorDate, localId, writtenToast } from "../utils/operations";
import {
  ENVELOPE_LONG, ceilingOf, currentBalanceOf, holdsSecurities, isInvestment, isRegulated, lastReadingDate,
  maturityOf, perfViewOf, versedNet, type PerfView,
} from "../utils/accountRows";
import { SOCIAL_RATE, avAllowanceOf, exitTaxes, exitTexts, versedUnknown } from "../utils/exitTax";
import { lossCarryForward, lossOpening, realizedByAccount } from "../utils/realized";
import { taxGroups, unitOf } from "../utils/foyerFiscal";
import { taxFreeWithdrawal } from "../utils/avAllowance";
import { buildOperations, type Operation } from "../utils/accountHistory";
import { euroFundRate, incomeByMonth, lastMonths, yearInterest } from "../utils/livrets";
import { accountApportsSeries, frenchDay, periodStart } from "../utils/growth";
import { computePeriodPerf } from "../utils/householdPerf";
import { cashLabel, lastCash } from "../utils/cash";
import { todayLocalIso } from "../utils/dates";
import { withPlans } from "../utils/plans";
import { fmtDate, fmtPct } from "../utils/format";
import { computeGeoBreakdown } from "../utils/geo";
import { resolveZones, type ZoneWeight } from "../utils/tickerGeo";
import { legacyPair, legacyZones, loadMigrated, loadOverrides, markMigrated, tickerZoneKey } from "../utils/geoOverrides";
import type { PortfolioLine } from "../types";
import { useIsPhone } from "../platform";
import "../components/patrimoine/patrimoine.css";

type Panel =
  | null
  | { kind: "op"; tab?: OpTab; positionId?: string }
  | { kind: "update" }
  | { kind: "position"; line: PortfolioLine }
  | { kind: "journal"; op: Operation }
  | { kind: "edit-op"; op: Operation }
  | { kind: "goal" }
  | { kind: "menu" }
  | { kind: "plan" }
  | { kind: "edit"; focus?: AccountEditFocus }
  | { kind: "delete" };

const PERIOD_PERF = { "1M": "m1", "3M": "m3", "1A": "y1" } as const;

/**
 * Fiche compte (/patrimoine/:id) : valeur, versé net et plus-value, impôt de
 * sortie estimé quand il se calcule, courbe valeur / versé net, positions,
 * fiscalité du plan, objectif, dividendes et journal typé. En vue foyer (ids
 * préfixés), les écritures visent le titulaire du compte, sans quitter le foyer.
 */
export function ComptesDetailPage() {
  const { accountId = "" } = useParams();
  const navigate = useNavigate();
  const app = useAppData();
  const { isFoyer, scope } = useScope();
  const write = useWriteProfile();
  const owners = useOwners();
  const phone = useIsPhone();
  const [period, setPeriod] = useState<EvoPeriod>("Tout");
  const [panel, setPanel] = useState<Panel>(null);
  const [params, setParams] = useSearchParams();
  const [editingTicker, setEditingTicker] = useState<string | null>(null);
  // Zones en cours d'enregistrement, montrées aussitôt (null = retour à la table par défaut).
  const [savingZones, setSavingZones] = useState<Record<string, ZoneWeight[] | null>>({});
  const toast = useToast();

  const account = app.accounts.find((a) => a.id === accountId);
  const today = todayLocalIso();
  const ops = useMemo(
    () => (account ? buildOperations(account, app.entries, app.allPositions, app.dividendsReceived, app.operations ?? []) : []),
    [account, app.entries, app.allPositions, app.dividendsReceived, app.operations],
  );
  const operations = app.operations ?? [];

  // Ouverture par l'adresse (recherche) : ?position= ouvre la feuille de la
  // ligne, ?action=operation la feuille d'opération, ?action=modifier&champ=
  // « Modifier le compte » sur le champ à remplir (alerte « À compléter »). Le
  // paramètre est retiré en replace AVANT que la feuille s'ouvre : la feuille
  // pose elle-même son entrée d'historique, la page n'en ajoute aucune.
  const askedPosition = params.get("position");
  const askedAction = params.get("action");
  const askedField = params.get("champ");
  useEffect(() => {
    if (!account || (askedPosition == null && askedAction == null)) return;
    const line = askedPosition ? app.portfolios[account.id]?.lines.find((l) => l.position.id === askedPosition) : undefined;
    // En foyer, l'opération vise le titulaire (writeTo, plus bas).
    const canOperateNow = write.canWrite || (write.reason === "foyer" && !!splitScopedId(account.id));
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("position");
      next.delete("action");
      next.delete("champ");
      // Fermer la feuille laisse sur la liste qui porte la ligne.
      if (line && phone) next.set("onglet", "positions");
      return next;
    }, { replace: true });
    if (line) setPanel({ kind: "position", line });
    else if (askedAction === "operation" && canOperateNow) setPanel({ kind: "op" });
    else if (askedAction === "modifier" && canOperateNow) {
      setPanel({ kind: "edit", focus: askedField === "ouverture" || askedField === "verse" ? askedField : undefined });
    }
  }, [account, askedPosition, askedAction, askedField, app.portfolios, write.canWrite, write.reason, phone, setParams]);

  if (!account) return <Navigate to={patrimoinePath()} replace />;

  const id = account.id;
  const ownerId = isFoyer ? splitScopedId(id)?.profileId ?? "" : scope.kind === "profile" ? scope.id : app.currentProfile;
  const owner = owners(ownerId);
  const group = groupOf(account);
  const securities = holdsSecurities(account);
  const portfolio = app.portfolios[id] ?? null;
  const lines = portfolio?.lines ?? [];
  // Onglet du téléphone dans l'adresse : revenir sur la fiche rouvre le même.
  // Réécrit en replace, sans entrée d'historique.
  const asked = readAccountTab(params);
  const phoneTab: AccountTab = asked === "positions" && !securities ? "apercu" : asked;
  const setPhoneTab = (t: AccountTab) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (t === "apercu") next.delete("onglet");
      else next.set("onglet", t);
      return next;
    }, { replace: true });
  // Lignes détenues (une ligne vendue reste pour son historique) : comme le point.
  const heldLines = lines.some((l) => l.position.shares > 0);
  const cash = lastCash(id, app.entries, app.accounts);
  const balance = currentBalanceOf(account, app.projection?.per_account ?? []);
  const versed = versedNet(account, app.entries);
  const reading = lastReadingDate(id, app.entries);
  // Borne des mouvements d'espèces : le dernier solde constaté (règle du serveur).
  const anchor = lastAnchorDate(id, app.entries, operations);
  const m = app.maturities.find((x) => x.account_id === id);
  const maturity = maturityOf(account, m);
  const ceiling = ceilingOf(app.envelopeSummaries.find((e) => e.account_id === id));
  const stat = app.accountReturns[id];
  const ownEntries = app.entries.filter((e) => e.account_id === id);
  // Versé inconnu : aucun versé enregistré, ou solde repris d'ailleurs. La
  // plus-value « valeur − versé » serait fausse (exitTax.ts::versedUnknown).
  const unknownVersed = versedUnknown(account, app.entries, balance);
  // Sur tous les comptes : l'abattement AV se répartit entre les contrats du titulaire.
  const exitTax = exitTaxes(
    {
      accounts: app.accounts, entries: app.entries, portfolios: app.portfolios, projection: app.projection,
      maturities: app.maturities, households: app.households, tax_savings: app.taxSavings,
    },
    (x) => (isFoyer ? splitScopedId(x)?.profileId ?? "" : ownerId),
  ).get(id);
  const taxSaving = app.taxSavings.flatMap((s) => s.per_declarant).find((d) => d.profile_id === ownerId) ?? null;
  const year = today.slice(0, 4);
  const plan = fiscalPlan(account, maturity, { taxSaving, year, avAllowance: avAllowanceOf(app.households, ownerId) });

  // Rendement de la période : le XIRR du serveur pour « Tout », le même calcul
  // fenêtré (householdPerf) sinon — jamais pour un compte que le serveur ne
  // sait pas mesurer (jamais réévalué : rend06).
  let perf: PerfView = perfViewOf(account, stat, portfolio, reading, today);
  if (period !== "Tout" && (perf.kind === "stat" || perf.kind === "pru")) {
    const windowed = stat && isInvestment(account.envelope_type)
      ? computePeriodPerf(
          { accounts: [account], entries: ownEntries, account_history: { [id]: app.accountHistory[id] ?? [] } },
          app.benchmarkLevels,
        )?.[PERIOD_PERF[period]]
      : null;
    perf = windowed && windowed.return_cumulative != null ? { kind: "stat", stat: windowed } : { kind: "none", reason: "untracked", since: null };
  }
  const from = period === "Tout" ? undefined : periodStart(period, today);
  const series = accountApportsSeries({ accounts: app.accounts, entries: app.entries, account_history: app.accountHistory }, id, from, today);

  // Le bouton bascule directement sur le profil du titulaire : il le nomme.
  const chooseBtn = (
    <Button variant="primary" icon="users" onClick={() => write.chooseProfile(ownerId)}>
      Profil de {owner.name}
    </Button>
  );
  const writeBlock = write.reason === "foyer"
    ? chooseBtn
    : <span className="pat-field-hint">{write.reason === "lecture" ? "Lecture seule." : "Hors ligne : lecture seule."}</span>;
  // En foyer, le titulaire est connu (id préfixé) : les écritures (opérations,
  // programmes, modifier ou supprimer le compte) visent son profil directement,
  // sans quitter la vue.
  const writeTo = write.reason === "foyer" && ownerId ? ownerId : undefined;
  const canOperate = write.canWrite || !!writeTo;
  const open = (p: Panel) => setPanel(p);
  const close = () => setPanel(null);
  // Modifier une opération du journal : les aperçus partent des espèces d'avant
  // elle, et sa propre saisie ne borne pas sa date.
  const editing = panel?.kind === "edit-op" && panel.op.operation ? { record: panel.op.operation, cashDelta: panel.op.cashDelta ?? 0 } : null;
  const editBound = editing ? lastAnchorDate(id, app.entries, operations, editing.record.id) : null;
  const editable = (op: Operation) => !!op.operation && (op.operation.kind === "releve" || tabOfOperation(op.operation.kind) !== null);
  // Les feuilles attendent la relecture avant de se fermer : une opération
  // ouverte aussitôt après partirait sinon des espèces d'avant l'écriture.
  const done = async () => { await app.reload(); };

  // ── En-tête ──
  const envelopeChip = account.asset_class === "crypto" ? "Crypto" : ENVELOPE_LONG[account.envelope_type];
  // La date du jour n'apprend rien ; celle d'un relevé dit l'âge du solde.
  const valueLabel = securities || !reading ? "Valeur" : `Solde au ${fmtDate(reading)}`;
  const chips = (
    <>
      <Chip className="acct-chip-owner"><Avatar name={owner.name} size={22} variant={owner.variant} />{owner.name}</Chip>
      {envelopeChip !== account.label && <Chip>{envelopeChip}</Chip>}
      {account.opening_date && <Chip icon="cal">{account.envelope_type === "pee" ? "Adhésion le" : "Ouvert le"} {frenchDay(account.opening_date)}</Chip>}
      {maturity?.matured && <Chip variant="violet" icon="checkc">Plus de {maturity.years} ans</Chip>}
      {/* Date manquante : rappelée une fois, dans la carte fiscale (avec son lien). */}
    </>
  );
  const actions = (
    <div className="acct-head-right">
      <div className="acct-head-actions">
        {write.canWrite ? (
          <>
            <IconButton icon="more" label="Gérer le compte" onClick={() => open({ kind: "menu" })} />
            <Button variant="secondary" icon="pencil" onClick={() => open({ kind: "update" })}>Mettre à jour</Button>
            <Button variant="primary" icon="plus" onClick={() => open({ kind: "op" })}>Opération</Button>
          </>
        ) : writeTo ? (
          <>
            <IconButton icon="more" label="Gérer le compte" onClick={() => open({ kind: "menu" })} />
            <Button variant="secondary" icon="pencil" onClick={() => open({ kind: "update" })}>Mettre à jour</Button>
            <Button variant="primary" icon="plus" onClick={() => open({ kind: "op" })}>Opération</Button>
          </>
        ) : (
          <Button variant="primary" icon="plus" disabled>Opération</Button>
        )}
      </div>
    </div>
  );

  // ── Indicateurs ──
  const gain = balance - versed;
  const livret = isRegulated(account.envelope_type) && account.envelope_type !== "pel";
  // Un PER est bloqué jusqu'à la retraite : pas de « retrait total ».
  const taxLabel = account.envelope_type === "per" ? "Impôt à la sortie" : "Impôt si retrait total";
  const kpis: Kpi[] = [
    {
      label: "Versé net",
      value: <Money value={versed} currency={app.currency} size="lg" />,
      info: account.total_deposits != null ? "Total versé déclaré." : "Versements moins retraits, depuis l'ouverture.",
    },
    {
      label: securities ? "Plus-value latente" : livret ? "Intérêts" : "Intérêts et gains",
      value: unknownVersed ? <span className="u-faint">—</span> : <Money value={gain} currency={app.currency} size="lg" signed tone="auto" />,
      info: "Valeur actuelle moins versé net.",
      // Livret : le taux réglementé dit déjà le rendement, pas de % en plus.
      sub: unknownVersed
        ? <span className="pat-badge--warn">versé incomplet : renseigne le total versé (⋯ › Modifier)</span>
        : versed > 0 && !livret ? <>{fmtPct((gain / versed) * 100, { signed: true })} des versements</> : undefined,
    },
  ];
  if (exitTax?.estimated) {
    const t = exitTexts(exitTax, account.envelope_type);
    // PEA de moins de 5 ans : à plus-value égale, l'impôt tombe aux prélèvements sociaux à l'échéance.
    const atMaturity =
      exitTax.regime === "pfu" && (account.envelope_type === "pea" || account.envelope_type === "pea_pme") && maturity?.date
        ? { date: fmtDate(maturity.date, "long"), tax: Math.max(0, exitTax.gain) * SOCIAL_RATE }
        : null;
    kpis.push(
      {
        label: taxLabel,
        value: <Money value={exitTax.tax} currency={app.currency} size="lg" />,
        sub: atMaturity ? <><Money value={atMaturity.tax} currency={app.currency} /> dès le {atMaturity.date}</> : t.rule,
        info: atMaturity
          ? `${t.why} Dès le ${atMaturity.date} (5 ans) : prélèvements sociaux seuls, ${fmtPct(SOCIAL_RATE * 100, { decimals: 1 })}, à plus-value égale.`
          : t.why,
      },
      {
        label: "Valeur nette de sortie",
        value: <Money value={balance - exitTax.tax} currency={app.currency} size="lg" />,
        ...(atMaturity && { sub: <><Money value={balance - atMaturity.tax} currency={app.currency} /> dès le {atMaturity.date}</> }),
        info: atMaturity
          ? `Ce que ${owner.name} toucherait en clôturant, impôt déduit. Dès le ${atMaturity.date}, à valeur égale.`
          : `Ce que ${owner.name} toucherait en clôturant, impôt déduit.`,
      },
    );
  } else if (exitTax?.reason === "versed") {
    kpis.push(
      { label: taxLabel, value: <span className="u-faint">—</span>, sub: "versé inconnu" },
      { label: "Valeur nette de sortie", value: <span className="u-faint">—</span> },
    );
  } else if (exitTax?.reason === "tmi") {
    kpis.push({
      label: taxLabel,
      value: <span className="u-faint">—</span>,
      sub: "TMI inconnue",
      info: "Les versements déduits sont imposés à la TMI du foyer : renseigne ses revenus dans Fiscalité & foyer.",
    });
  } else if (livret) {
    // « exonérés » est dans la carte fiscale ; 0 € suffit ici.
    kpis.push({ label: taxLabel, value: <Money value={0} currency={app.currency} size="lg" /> });
  }
  // Assurance-vie de plus de 8 ans : le rachat qui tient dans l'abattement de l'année (estimé).
  const taxFree = taxFreeWithdrawal(
    {
      accounts: app.accounts, entries: app.entries, portfolios: app.portfolios, projection: app.projection,
      maturities: app.maturities, households: app.households,
    },
    id,
    (x) => (isFoyer ? splitScopedId(x)?.profileId ?? "" : ownerId),
    year,
  );
  if (taxFree != null) {
    kpis.push({
      label: `Rachat sans impôt en ${year}`,
      value: <Money value={taxFree} currency={app.currency} size="lg" />,
      sub: "estimé",
      info: "Gains rachetés jusqu'à l'abattement du foyer, hors prélèvements sociaux.",
    });
  }
  // Livret A, LDDS, LEP : les intérêts de l'année, au taux en vigueur, sur les soldes saisis.
  const interestYear = yearInterest(account, app.entries, +year);
  if (interestYear != null) {
    kpis.splice(2, 0, {
      label: `Intérêts estimés ${year}`,
      value: <Money value={interestYear} currency={app.currency} size="lg" />,
      // « crédités » : « versés » désigne partout les dépôts de l'utilisateur.
      sub: `crédités le 31 déc. ${year}`,
      info: "Règle des quinzaines, sur les soldes saisis et le taux en vigueur.",
    });
  }

  // ── Anatomie (maquette 0.5) : versé net, plus-value, impôt, reste jusqu'à
  // l'objectif, sur une barre. Ce qu'elle montre quitte la bande d'indicateurs ;
  // le reste (intérêts estimés, rachat sans impôt, réalisé) y demeure.
  const gainLabel = securities ? "Plus-value" : livret ? "Intérêts" : "Intérêts et gains";
  const anatomyTax = exitTax?.estimated ? exitTax.tax : livret ? 0 : null;
  const showAnatomy = !unknownVersed && versed > 0;
  const pea5 =
    exitTax?.estimated && exitTax.regime === "pfu" && (account.envelope_type === "pea" || account.envelope_type === "pea_pme") && maturity?.date
      ? { date: fmtDate(maturity.date, "long"), tax: Math.max(0, exitTax.gain) * SOCIAL_RATE }
      : null;
  const accountProj = withPlans(app.projection, app.plans ?? [], today, app.allPositions).projection?.per_account.find((p) => p.account_id === id);
  const goalPace =
    account.target > 0 && balance < account.target && accountProj && accountProj.monthly_avg_contribution > 0.5 && accountProj.estimated_target_date
      ? { when: monthYear(accountProj.estimated_target_date), monthly: accountProj.monthly_avg_contribution }
      : null;
  if (showAnatomy) {
    const covered = new Set(["Versé net", securities ? "Plus-value latente" : gainLabel]);
    // Un livret garde « Impôt si retrait total : 0 € » dans la bande : la barre
    // n'a pas de segment d'impôt à lui donner.
    if (exitTax?.estimated) {
      covered.add(taxLabel);
      covered.add("Valeur nette de sortie");
    }
    for (let i = kpis.length - 1; i >= 0; i--) if (covered.has(kpis[i].label as string)) kpis.splice(i, 1);
  }
  const anatomyBlock = showAnatomy && (
    <AccountAnatomy
      balance={balance}
      versed={versed}
      tax={anatomyTax}
      taxLabel={`${account.envelope_type === "per" ? "Impôt à la sortie" : "Impôt"}${exitTax?.estimated ? ` · ${exitTexts(exitTax, account.envelope_type).rule}` : ""}`}
      gainLabel={gainLabel}
      gainPct={versed > 0 && !livret ? (gain / versed) * 100 : null}
      target={account.target}
      pace={goalPace}
      netNote={pea5 ? <><Money value={balance - pea5.tax} currency={app.currency} /> dès le {pea5.date}</> : undefined}
      taxNote={pea5 ? <><Money value={pea5.tax} currency={app.currency} /> dès le {pea5.date}</> : undefined}
      info={{
        taxName: taxLabel,
        versed: account.total_deposits != null ? "Total versé déclaré." : "Versements moins retraits, depuis l'ouverture.",
        tax: exitTax?.estimated
          ? pea5
            ? `${exitTexts(exitTax, account.envelope_type).why} Dès le ${pea5.date} (5 ans) : prélèvements sociaux seuls, ${fmtPct(SOCIAL_RATE * 100, { decimals: 1 })}, à plus-value égale.`
            : exitTexts(exitTax, account.envelope_type).why
          : undefined,
        net: exitTax?.estimated
          ? pea5
            ? `Ce que ${owner.name} toucherait en clôturant, impôt déduit. Dès le ${pea5.date}, à valeur égale.`
            : `Ce que ${owner.name} toucherait en clôturant, impôt déduit.`
          : undefined,
      }}
      onGoal={write.canWrite ? () => open({ kind: "goal" }) : undefined}
      currency={app.currency}
    />
  );

  // Compte-titres : ventes et dividendes de l'année (journal), moins-values en report du foyer.
  if (account.envelope_type === "cto") {
    const r = realizedByAccount([account], app.operations ?? [], year, app.allPositions).get(id);
    // Le report vit dans le foyer fiscal du titulaire : en couple, le sien seul.
    const sameTaxHousehold = taxGroups(app.accounts, app.households).find((g) => g.accounts.some((a) => a.id === id))?.accounts ?? app.accounts;
    // Avec le report de l'avis d'impôt saisi dans le foyer (ventes d'avant le journal).
    const unit = ownerId ? unitOf(app.households, ownerId) : null;
    const opening = unit ? lossOpening(unit.declarants, +year) : null;
    const carry = lossCarryForward(sameTaxHousehold, app.operations ?? [], +year, app.allPositions, opening);
    if (r || carry > 0) {
      const subs = [
        r && r.dividends > 0 && <span key="d">dividendes <Money value={r.dividends} currency={app.currency} /></span>,
        carry >= 0.5 && <span key="c">report <Money value={-carry} currency={app.currency} signed /></span>,
      ].filter(Boolean);
      kpis.push({
        label: `Réalisé ${year}`,
        value: (
          <span className="acct-realized">
            <Money value={r?.gains ?? 0} currency={app.currency} size="lg" signed />
            <span aria-hidden="true"> / </span>
            <Money value={-(r?.losses ?? 0)} currency={app.currency} size="lg" signed />
          </span>
        ),
        sub: subs.length ? <>{subs.flatMap((s, i) => (i ? [" · ", s] : [s]))}</> : undefined,
      });
    }
  }

  // ── Cartes ──
  const positionsActions = canOperate ? (
    <div className="acct-card-actions">
      {lines.length > 0 && <Button variant="secondary" icon="minus" onClick={() => open({ kind: "op", tab: "vente" })}>Vendre</Button>}
      <Button variant="secondary" icon="plus" onClick={() => open({ kind: "op", tab: "achat" })}>Acheter</Button>
    </div>
  ) : undefined;
  const positionsCard = securities && (
    <PositionsCard
      lines={lines}
      cashName={cashLabel(account.envelope_type)}
      cash={cash}
      total={balance}
      currency={app.currency}
      actions={positionsActions}
      onOpen={(line) => open({ kind: "position", line })}
      onCash={() => (canOperate ? open({ kind: "update" }) : undefined)}
      empty={
        <EmptyState
          compact
          icon="trend"
          title="Aucune ligne"
          action={canOperate ? <Button variant="secondary" icon="plus" onClick={() => open({ kind: "op", tab: "achat" })}>Ajouter une ligne</Button> : undefined}
        />
      }
    />
  );

  // Zones du titulaire, sur le serveur ; à défaut celles saisies sur cet
  // appareil avant (reprises par useLegacyZoneMigration), puis la table.
  const legacy = loadOverrides();
  const migrated = loadMigrated();
  /** Zones propres au titulaire (null : la table par défaut). */
  const ownZones = (t: string): ZoneWeight[] | null => {
    const own = t in savingZones ? savingZones[t] : app.tickerZones[tickerZoneKey(isFoyer, ownerId, t)] ?? legacyZones(legacy, migrated, ownerId, t);
    return own?.length ? own : null;
  };
  const resolve = (t: string): ZoneWeight[] => {
    const own = ownZones(t);
    return resolveZones(t, own ? { [t]: own } : {});
  };
  const saveZones = async (t: string, zones: ZoneWeight[] | null) => {
    // « Annuler » réécrit les zones d'avant (celles de l'appareil comprises) ou la table.
    const before = ownZones(t) ?? [];
    setSavingZones((m) => ({ ...m, [t]: zones }));
    try {
      await invoke("set_ticker_zones", { profileId: ownerId, ticker: t, zones: zones ?? [] });
      markMigrated([legacyPair(ownerId, t)]);
      toast.show(
        writtenToast(
          zones ? `Zones de ${t} enregistrées` : `Zones de ${t} réinitialisées`,
          () => invoke("set_ticker_zones", { profileId: ownerId, ticker: t, zones: before }),
          app.reload,
        ),
      );
      await app.reload();
    } catch (e) {
      toast.show({ message: `Zones de ${t} non enregistrées : ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setSavingZones(({ [t]: _, ...rest }) => rest);
    }
  };
  const geo = lines.length > 0
    ? computeGeoBreakdown(lines.map((l) => ({ ticker: l.position.ticker, marketValue: l.market_value, shares: l.position.shares, avgCost: l.position.avg_cost })), resolve)
    : null;
  const geoCard = geo && (
    <Card>
      <details>
        <summary className="ui-card-title" style={{ cursor: "pointer" }}>Répartition géographique</summary>
        <div className="geo-grid" style={{ marginTop: 16 }}>
          <GeoDonut breakdown={geo} currency={app.currency} />
          <GeoMap breakdown={geo} />
        </div>
        <ul className="geo-assets">
          {[...new Set(lines.map((l) => l.position.ticker))].map((ticker) => {
            const zones = resolve(ticker);
            const todo = zones.some((z) => z.zone === "Non classé");
            return (
              <li key={ticker} className="geo-asset-row">
                <span className="geo-asset-ticker">{ticker}</span>
                <button type="button" className={`geo-asset-badge${todo ? " geo-asset-badge--todo" : ""}`} disabled={!canOperate} onClick={() => setEditingTicker(ticker)}>
                  {zones.length === 1 ? zones[0].zone : `${zones.length} zones`}
                </button>
              </li>
            );
          })}
        </ul>
      </details>
      {editingTicker && canOperate && (
        <GeoZoneEditor
          key={editingTicker}
          ticker={editingTicker}
          current={resolve(editingTicker)}
          canReset={ownZones(editingTicker) != null}
          onSave={(t: string, w: ZoneWeight[]) => void saveZones(t, w)}
          onReset={(t: string) => void saveZones(t, null)}
          onClose={() => setEditingTicker(null)}
        />
      )}
    </Card>
  );

  const evolution = (
    <EvolutionCard
      perf={perf}
      period={period}
      onPeriod={setPeriod}
      series={series}
      currency={app.currency}
      apportsLabel="Versé net"
    />
  );
  const taxCard = (
    <TaxCard plan={plan} ceiling={ceiling} currency={app.currency} label={account.label} title={taxCardTitle(account)} onFix={canOperate ? () => open({ kind: "edit" }) : undefined} />
  );
  // Un objectif fixé se lit sur l'anatomie (et s'y modifie) ; la carte reste
  // pour en fixer un, ou quand l'anatomie n'est pas montrée.
  const goalCard = !(showAnatomy && account.target > 0) && (
    <GoalCard
      account={account}
      current={balance}
      proj={accountProj}
      currency={app.currency}
      onEdit={write.canWrite ? () => open({ kind: "goal" }) : undefined}
    />
  );
  const incomeCard = (
    <IncomeCard rows={incomeByMonth({ accounts: [account], entries: app.entries, dividends: app.dividendsReceived }, lastMonths(today))} currency={app.currency} interestLabel={euroFundRate(account) != null ? "Intérêts du fonds euros" : undefined} />
  );
  const opsCard = <OperationsCard ops={ops} currency={app.currency} onOpen={(op) => open({ kind: "journal", op })} />;
  const plansCard = (
    <PlansCard
      account={account}
      plans={(app.plans ?? []).filter((p) => p.account_id === id)}
      lines={lines}
      currency={app.currency}
      canWrite={canOperate}
      profileId={writeTo}
      onSaved={done}
    />
  );

  return (
    <div className="pat-page">
      <PageHeader
        crumbs={[{ label: "Patrimoine", href: patrimoinePath() }, { label: GROUP_META[group].label, href: patrimoinePath({ groupe: group }) }]}
        leading={<span className="acct-tile" aria-hidden="true"><Glyph name={GROUP_META[group].glyph} size={26} /></span>}
        title={account.label}
        chips={chips}
        actions={actions}
      />
      <section className="acct-hero" aria-label={valueLabel}>
        <div className="label-micro">{valueLabel}</div>
        <Money value={balance} currency={app.currency} decimals={2} size="hero" roll className="acct-hero-num" />
        {anatomyBlock}
      </section>
      {kpis.length > 0 && <KpiStrip items={kpis} />}

      {phone ? (
        <>
          <Tabs<AccountTab>
            label="Sections du compte"
            value={phoneTab}
            onChange={setPhoneTab}
            items={[
              { value: "apercu", label: "Aperçu" },
              ...(securities ? [{ value: "positions" as const, label: "Positions", count: lines.length }] : []),
              { value: "operations", label: "Opérations", count: ops.filter((o) => o.kind !== "releve").length },
            ]}
          />
          {phoneTab === "apercu" && <>{evolution}{taxCard}{goalCard}{plansCard}{incomeCard}</>}
          {phoneTab === "positions" && <>{positionsCard}{geoCard}</>}
          {phoneTab === "operations" && <OperationsCard ops={ops} currency={app.currency} onOpen={(op) => open({ kind: "journal", op })} collapsible={false} />}
        </>
      ) : (
        <>
          <div className="ui-grid ui-grid--split pat-cols">
            <div className="ui-span-8 ui-stack">
              {evolution}
              {positionsCard}
              {geoCard}
            </div>
            <div className="ui-span-4 ui-stack">
              {taxCard}
              {goalCard}
              {plansCard}
              {incomeCard}
            </div>
          </div>
          {opsCard}
        </>
      )}

      {panel?.kind === "op" && (
        <OperationSheet
          account={account}
          cash={cash}
          lastDate={anchor}
          lines={lines}
          initialTab={panel.tab}
          initialPositionId={panel.positionId}
          currency={app.currency}
          onClose={close}
          onDone={done}
          profileId={writeTo}
        />
      )}
      {panel?.kind === "update" && (
        <UpdateBalanceSheet account={account} cash={cash} lastDate={anchor} entries={app.entries} hasLines={heldLines} currency={app.currency} onClose={close} onDone={done} profileId={writeTo} />
      )}
      {editing && (
        editing.record.kind === "releve" ? (
          <UpdateBalanceSheet account={account} cash={cash} lastDate={editBound} hasLines={heldLines} currency={app.currency} onClose={close} onDone={done} profileId={writeTo} editing={editing} />
        ) : (
          <OperationSheet account={account} cash={cash} lastDate={editBound} lines={lines} currency={app.currency} onClose={close} onDone={done} profileId={writeTo} editing={editing} />
        )
      )}
      {panel?.kind === "position" && (
        <PositionSheet
          line={panel.line}
          currency={app.currency}
          canWrite={canOperate}
          writeBlock={writeBlock}
          onClose={close}
          onDone={done}
          profileId={writeTo}
          onAction={(tab) => open({ kind: "op", tab, positionId: panel.line.position.id })}
        />
      )}
      {panel?.kind === "journal" && (
        <OperationDetailSheet
          op={panel.op}
          currency={app.currency}
          canOperate={canOperate}
          canWriteLegacy={write.canWrite}
          writeBlock={writeBlock}
          profileId={writeTo}
          onClose={close}
          onEdit={editable(panel.op) ? () => open({ kind: "edit-op", op: panel.op }) : undefined}
          onDeleteEntry={(entryId) => app.deleteEntry(entryId)}
          onDone={done}
        />
      )}
      {panel?.kind === "goal" && <GoalSheet account={account} onClose={close} onDone={done} />}
      {panel?.kind === "menu" && (
        <Sheet open onClose={close} title="Gérer le compte" description={account.label}>
          <div className="pat-form">
            <Button variant="secondary" icon="cal" block onClick={() => open({ kind: "plan" })}>Programmer un versement</Button>
            <Button variant="secondary" icon="pencil" block onClick={() => open({ kind: "edit" })}>Modifier le compte</Button>
            <Button variant="danger" icon="x" block onClick={() => open({ kind: "delete" })}>Supprimer le compte</Button>
          </div>
        </Sheet>
      )}
      {panel?.kind === "plan" && (
        <PlanSheet account={account} lines={lines} currency={app.currency} profileId={writeTo} onClose={close} onSaved={done} />
      )}
      {panel?.kind === "edit" && (
        <AccountEditModal account={account} profileId={writeTo} focus={panel.focus} onClose={close} onSaved={done} onCorrectBalance={() => open({ kind: "op", tab: "correction" })} />
      )}
      {panel?.kind === "delete" && (
        <DeleteAccountModal
          accountLabel={account.label}
          onClose={close}
          onConfirm={async () => {
            try {
              await invoke("delete_account", { ...(writeTo ? { profileId: writeTo } : {}), accountId: localId(id, writeTo) });
              // Quitter la fiche avant le rechargement : le compte disparu
              // redirigerait sinon vers la page Patrimoine sans son filtre.
              navigate(patrimoinePath({ groupe: group }));
              void app.reload();
            } catch {
              close();
            }
          }}
        />
      )}
    </div>
  );
}
