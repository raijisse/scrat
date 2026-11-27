import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { joinNames, useScope } from "../ScopeContext";
import { useIsPhone } from "../platform";
import { buildInsights } from "../utils/alerts";
import { useSeenInsights } from "../utils/seenInsights";
import { todayLocalIso } from "../utils/dates";
import { fmtNumber, fmtPct } from "../utils/format";
import { useMoney } from "../utils/money";
import { useWritesLocked } from "../utils/offline";
import type { DashboardData, Household } from "../types";
import { HouseholdModal, type HouseholdFocus } from "../components/HouseholdModal";
import { PrivacyToggle } from "../components/PrivacyToggle";
import { Button, Card, CardHeader, InsightList, PageHeader } from "../components/ui";
import { CeilingsCard } from "../components/fiscal/CeilingsCard";
import { DeclarationCard } from "../components/fiscal/DeclarationCard";
import { DeadlinesCard } from "../components/fiscal/DeadlinesCard";
import { ExitTaxCard } from "../components/fiscal/ExitTaxCard";
import { FoyerSummaryCard, HouseholdSharesCard } from "../components/fiscal/HouseholdCards";
import { PerTaxCard } from "../components/fiscal/PerTaxCard";
import {
  ceilingRows, deadlines, declarationModel, exitTax, householdShares, notOpened, ownerOf,
  perModel, propertyRowLabel, type FiscalData, type Member,
} from "../components/fiscal/fiscalModel";
import { FISCALITE_CARD, readFoyerField } from "../components/shell/routes";
import { householdOf, isSeparate, partsLabel, unitOf } from "../utils/foyerFiscal";
import "../components/fiscal/fiscal.css";

const EMPTY_PROJECTION: DashboardData["projection"] = { per_account: [], total_current: 0, total_target: 0, estimated_target_date: null };

/**
 * Fiscalité & foyer : ce que l'impôt change à ton patrimoine, chaque chiffre
 * une seule fois. D'abord ce qui se fait (PER avant le 31 décembre, plafonds,
 * échéances), puis ce qui est (si tout était retiré aujourd'hui, parts du
 * foyer), et « À surveiller ». Marche en vue foyer (ids « profil:id ») comme
 * en vue profil. Au téléphone, l'ordre du DOM ; à l'ordinateur, deux colonnes.
 */
export function FiscalitePage() {
  const app = useAppData();
  const { profiles, households, currency, netWorth, everLoaded, reload } = app;
  const { scope, isFoyer, household: scopeHousehold, members: scopeMembers, foyers, setScope } = useScope();
  const isPhone = useIsPhone();
  const offline = useWritesLocked();
  const money = useMoney();
  const [editing, setEditing] = useState(false);
  const [focus, setFocus] = useState<HouseholdFocus | undefined>(undefined);
  const [params, setParams] = useSearchParams();
  const today = todayLocalIso();
  const year = today.slice(0, 4);

  const profileId = scope.kind === "profile" ? scope.id : "";
  const members: Member[] = useMemo(() => {
    if (isFoyer) return scopeMembers.map((p) => ({ id: p.id, name: p.name }));
    const p = profiles.find((x) => x.id === profileId);
    return p ? [{ id: p.id, name: p.name }] : [];
  }, [isFoyer, scopeMembers, profiles, profileId]);
  // Le foyer (déclarants, vue Foyer) et le foyer fiscal affiché : le foyer
  // lui-même, sauf en vue profil d'un couple en couple (le sien seul).
  const foyer: Household | null = isFoyer ? scopeHousehold : householdOf(households, profileId);
  const household: Household | null = isFoyer ? foyer : unitOf(households, profileId);
  const separate = !!foyer && isSeparate(foyer);
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;

  const data: FiscalData = {
    accounts: app.accounts,
    entries: app.entries,
    portfolios: app.portfolios,
    projection: app.projection ?? EMPTY_PROJECTION,
    envelope_summaries: app.envelopeSummaries,
    maturities: app.maturities,
    households,
    tax_savings: app.taxSavings,
    ceiling_status: app.ceilingStatus,
    net_worth: netWorth ?? { total_savings: 0, total_equity: 0, total: 0, latent_exit_tax: 0, properties: [] },
    properties: app.properties,
    property_updates: app.propertyUpdates,
    loans: app.loans,
  };

  const exit = exitTax(data, members);
  const rows = ceilingRows(data, members);
  const per = household ? perModel(data, household, profiles) : null;
  const items = deadlines(data, members, today, isFoyer);
  const hasPerAccount = data.accounts.some((a) => a.envelope_type === "per");
  const declaration = declarationModel(data, household, members, profiles, today);
  const insights = buildInsights({ ...data, positions: app.allPositions, plans: app.plans }, { today, profiles, profileId: profileId || undefined });
  // « Tout voir » garde tout ; ouvrir une alerte ici la retire aussi de l'accueil.
  const { markSeen } = useSeenInsights();
  // L'en-tête de la sortie reprend l'impôt calculé par le serveur ; le tableau
  // le détaille. Versé inconnu sur un compte : « — », jamais un total partiel.
  const latentTax = exit.unknown ? null : netWorth?.latent_exit_tax ?? exit.totalTax;

  const income = household?.declarants.reduce((t, d) => t + d.taxable_income, 0) ?? 0;
  // Espaces insécables dans chaque morceau : la ligne ne se coupe qu'aux « · ».
  const keep = (s: string) => s.replace(/ /g, " ");
  const tmiText = (t: number) => fmtPct(t, { ratio: true, decimals: 0 });
  const eyebrow = (isFoyer && household
    ? [
        `Foyer ${joinNames(members.map((m) => m.name))}`,
        separate ? "en couple" : partsLabel(household.parts, fmtNumber),
        income > 0 && `revenus ${money(income, currency, { text: true })}`,
        // En couple : la TMI de chacun ; sinon celle du foyer.
        separate
          ? per?.units.filter((u) => u.tmi != null).map((u) => `${u.name} TMI ${tmiText(u.tmi!)}`).join(" · ")
          : per?.tmi != null && `TMI ${tmiText(per.tmi)}`,
      ]
    : [
        members[0]?.name,
        foyer ? foyer.label : "aucun foyer fiscal",
        separate && "en couple",
        household && partsLabel(household.parts, fmtNumber),
      ]
  )
    .filter((s): s is string => !!s)
    .map(keep)
    .join(" · ");

  // Le foyer est global (pas un profil) : modifiable aussi en vue foyer, pas hors ligne.
  const openEditor = offline ? undefined : () => { setFocus(undefined); setEditing(true); };

  // ?foyer=revenus|plafond&qui= (alertes « À compléter », « Avis d'impôt ») :
  // la feuille s'ouvre sur le champ ; le paramètre part en replace avant.
  const asked = readFoyerField(params);
  useEffect(() => {
    if (!asked || !everLoaded) return;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("foyer");
      next.delete("qui");
      return next;
    }, { replace: true });
    if (offline) return;
    setFocus({ field: asked.field, profileId: asked.profileId });
    setEditing(true);
  }, [asked?.field, asked?.profileId, everLoaded, offline, setParams]);
  const myFoyer = !isFoyer ? foyers.find((h) => h.declarants.some((d) => d.profile_id === profileId)) : undefined;

  if (!everLoaded) {
    return (
      <div className="fisc-page">
        <PageHeader title="Fiscalité & foyer" />
      </div>
    );
  }

  return (
    <div className="fisc-page">
      <PageHeader
        eyebrow={eyebrow}
        title="Fiscalité & foyer"
        actions={
          <>
            <Button variant="secondary" icon="users" onClick={openEditor} disabled={!openEditor}>
              {household ? "Modifier le foyer" : "Configurer le foyer"}
            </Button>
            {!isPhone && <PrivacyToggle />}
          </>
        }
      />
      {declaration && <DeclarationCard model={declaration} currency={currency} />}

      <div className="fisc-layout">
        <PerTaxCard
          className="fisc-area-per"
          per={per}
          year={year}
          currency={currency}
          onEditHousehold={openEditor}
          hasPerAccount={hasPerAccount}
        />
        <CeilingsCard
          className="fisc-area-plafonds"
          rows={rows}
          suggestions={notOpened(data, members)}
          members={members}
          foyer={isFoyer}
          currency={currency}
        />
        <DeadlinesCard className="fisc-area-ech" items={items} />
        <ExitTaxCard
          id={FISCALITE_CARD.sortie}
          className="fisc-area-sortie"
          summary={exit}
          members={members}
          foyer={isFoyer}
          gross={netWorth?.total ?? 0}
          latentTax={latentTax}
          currency={currency}
        />
        {isFoyer && members.length > 1 ? (
          <HouseholdSharesCard
            className="fisc-area-parts"
            rows={householdShares(data, members, foyer)}
            propertyLabel={propertyRowLabel(data)}
            currency={currency}
          />
        ) : (
          <FoyerSummaryCard
            className="fisc-area-parts"
            household={foyer}
            unit={household}
            per={per}
            names={name}
            currency={currency}
            onEdit={openEditor}
            onShowFoyer={myFoyer ? () => void setScope({ kind: "foyer", householdId: myFoyer.id }) : undefined}
          />
        )}
      </div>

      <Card id={FISCALITE_CARD.surveiller}>
        <CardHeader title="À surveiller" />
        <InsightList items={insights} currency={currency} empty="Rien à signaler." onOpen={markSeen} />
      </Card>

      {editing && (
        <HouseholdModal
          profiles={profiles}
          household={foyer}
          preselect={members.map((m) => m.id)}
          focus={focus}
          ctoHolders={data.accounts.filter((a) => a.envelope_type === "cto").map((a) => ownerOf(a.id, members))}
          onClose={() => setEditing(false)}
          onSaved={() => void reload()}
        />
      )}
    </div>
  );
}
