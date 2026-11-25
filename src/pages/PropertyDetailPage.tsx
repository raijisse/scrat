import { useEffect, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { coDeclarantIds } from "../components/patrimoine/coOwners";
import { Avatar, Button, Card, CardHeader, Chip, DataTable, EmptyState, Glyph, KeyValueList, KpiStrip, Money, PageHeader, WithInfo, type Column } from "../components/ui";
import { patrimoinePath, propertyPath } from "../components/shell/routes";
import { PropertyUpdateSheet } from "../components/PropertyForm";
import { useOwners } from "../components/patrimoine/AccountCells";
import { LoansSection } from "../components/patrimoine/LoansSection";
import { EditPropertySheet, USAGE_LABELS, type PropertySaved } from "../components/patrimoine/PropertySheets";
import { propertyExitTax } from "../utils/exitTax";
import { normalizeLabel } from "../utils/mergeProfiles";
import { fmtDate, fmtPct } from "../utils/format";
import { todayLocalIso } from "../utils/dates";
import { currentOf, loansOf, statementCrd } from "../utils/propertyEquity";
import { invoke } from "../invoke-adapter";
import type { PropertyOwnerCopy, PropertyOwners, PropertyUpdate } from "../types";
import "../components/patrimoine/patrimoine.css";

/**
 * Fiche bien (/patrimoine/biens/:id) : valeur estimée, capital restant dû,
 * part nette et quote-part, capital remboursé, prêts et leur échéancier,
 * historique des estimations et mise à jour. Une valeur de bien est une
 * ESTIMATION : elle est dite comme telle. Avec un prêt, le restant dû suit son
 * échéancier (utils/propertyEquity). Le pourcentage affiché est le même pour
 * tous les co-propriétaires : la part du bien déjà payée (calc14) ; la
 * quote-part se lit à côté.
 */
export function PropertyDetailPage() {
  const { propertyId = "" } = useParams();
  const app = useAppData();
  const { isFoyer, scope, members, forgetSummaries } = useScope();
  const write = useWriteProfile();
  const owners = useOwners();
  const [updating, setUpdating] = useState(false);
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();
  const today = todayLocalIso();
  // « Ajoute le prêt » (Faire le point) : la feuille du prêt s'ouvre d'emblée,
  // une fois ; le paramètre part de l'adresse pour ne pas la rouvrir.
  const [params, setParams] = useSearchParams();
  const [askLoan] = useState(() => params.get("pret") === "ajouter");
  useEffect(() => {
    if (params.has("pret")) setParams((p) => { p.delete("pret"); return p; }, { replace: true });
  }, [params, setParams]);

  const property = app.properties.find((p) => p.id === propertyId);

  // Vue profil : les autres propriétaires ne sont pas dans les données du profil, on les lit.
  const profileId = !isFoyer && scope.kind === "profile" ? scope.id : null;
  const readId = profileId && property && !write.blocked ? property.id : null;
  const [others, setOthers] = useState<PropertyOwnerCopy[]>([]);
  // Liste vide gardée telle quelle : pas de rendu pour rien (bien à soi seul, le cas courant).
  const showOthers = (rest: PropertyOwnerCopy[]) => setOthers((prev) => (prev.length === 0 && rest.length === 0 ? prev : rest));
  useEffect(() => {
    showOthers([]);
    if (!profileId || !readId) return;
    let live = true;
    // Sans cette lecture (hors ligne, refus) : la fiche reste celle du profil seul.
    invoke<PropertyOwners>("get_property_owners", { profileId, propertyId: readId })
      .then((r) => r.owners.filter((o) => o.profile_id !== profileId))
      .then((rest) => live && showOthers(rest))
      .catch(() => {});
    return () => {
      live = false;
    };
    // app.properties : relu après chaque rechargement (parts changées ici ou ailleurs).
  }, [profileId, readId, app.properties]);

  if (!property) {
    // Lien écrit pour l'autre périmètre (préfixé ↔ brut) : même bien.
    const split = splitScopedId(propertyId);
    if (!isFoyer && split && scope.kind === "profile" && split.profileId === scope.id && app.properties.some((p) => p.id === split.localId)) {
      return <Navigate to={propertyPath(split.localId)} replace />;
    }
    if (isFoyer && !split) {
      const m = members.find((x) => app.properties.some((p) => p.id === `${x.id}:${propertyId}`));
      if (m) return <Navigate to={propertyPath(`${m.id}:${propertyId}`)} replace />;
    }
    return <Navigate to={patrimoinePath({ groupe: "immo" })} replace />;
  }

  const equity = { properties: app.properties, property_updates: app.propertyUpdates, loans: app.loans };
  const key = normalizeLabel(property.label);
  const group = app.properties.filter((p) => normalizeLabel(p.label) === key);
  const ids = group.map((p) => p.id);
  const summary = app.netWorth?.properties.find((s) => ids.includes(s.property_id));
  const ownerOf = (id: string) => (isFoyer ? splitScopedId(id)?.profileId ?? "" : scope.kind === "profile" ? scope.id : app.currentProfile);
  const holders = group.map((p) => ({ profileId: ownerOf(p.id), share: p.share }));
  const share = holders.reduce((t, h) => t + h.share, 0);

  // Une série d'estimations : par date, celle du bien de référence d'abord.
  const refId = summary?.property_id ?? property.id;
  const byDate = new Map<string, PropertyUpdate>();
  for (const u of [...app.propertyUpdates].filter((x) => ids.includes(x.property_id)).sort((a, b) => (a.property_id === refId ? 1 : 0) - (b.property_id === refId ? 1 : 0))) {
    byDate.set(u.date, u);
  }
  const updates = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  const last = updates[0] ?? null;
  const first = updates[updates.length - 1] ?? null;
  // Copies identiques d'un prêt de bien commun : celles du bien de référence.
  const loans = loansOf(equity, refId);
  const { value, crd } = currentOf(equity, refId, today);
  const net = share * (value - crd);
  const paidPct = value > 0 ? ((value - crd) / value) * 100 : 0;
  const firstLoan = loans.reduce<string | null>((m, l) => (m == null || l.loan.start_date < m ? l.loan.start_date : m), null);
  const repaid = loans.length
    ? loans.reduce((t, l) => t + l.view.capital_repaid, 0)
    : first && last ? statementCrd(first) - statementCrd(last) : 0;
  const reval = first && last && updates.length >= 2 ? last.estimated_value - first.estimated_value : null;
  // Plus-value si vendu aujourd'hui : chaque copie à sa quote-part (seuil de la surtaxe par cédant).
  const gainTaxes = group.map((p) => propertyExitTax(p, value, today)).filter((t) => t != null);
  const gainTax = gainTaxes.length ? gainTaxes.reduce((t, x) => t + x.tax, 0) : null;
  const writeId = isFoyer ? null : property.id;
  const me = writeId ? ownerOf(writeId) : "";
  const coOwnerIds = me ? coDeclarantIds(app.households ?? [], app.profiles ?? [], me) : [];
  // Prêts : ceux de la copie de référence, écrits chez son titulaire, aussi en foyer.
  const loanRef = isFoyer ? splitScopedId(refId) : null;
  const loanWrite = loanRef && !write.blocked
    ? { profileId: loanRef.profileId, propertyId: loanRef.localId }
    : write.canWrite && writeId ? { profileId: me, propertyId: writeId } : null;
  const loanCoOwners = loanWrite ? coDeclarantIds(app.households ?? [], app.profiles ?? [], loanWrite.profileId) : [];

  const holderChips = holders.map((h) => {
    const o = owners(h.profileId);
    return (
      <Chip key={h.profileId} className="acct-chip-owner">
        <Avatar name={o.name} size={22} variant={o.variant} />
        {`${o.name} · ${fmtPct(h.share * 100, { decimals: 0 })}`}
      </Chip>
    );
  });

  // Modifier ou mettre à jour le bien : aussi en foyer, chez le titulaire de la
  // copie affichée, sans quitter le foyer.
  const editTarget = isFoyer ? splitScopedId(property.id) : me ? { profileId: me, localId: property.id } : null;
  const canEdit = !!editTarget && !write.blocked;
  const editButton = canEdit ? (
    <Button variant="secondary" icon="gear" onClick={() => setEditing(true)}>Modifier le bien</Button>
  ) : null;

  const rank = (id: string) => {
    const i = app.profiles.findIndex((p) => p.id === id);
    return i < 0 ? app.profiles.length : i;
  };
  const otherChips = [...others].sort((a, b) => rank(a.profile_id) - rank(b.profile_id)).map((c) => {
    const o = owners(c.profile_id);
    const text = `${o.name} · ${fmtPct(c.share * 100, { decimals: 0 })}`;
    const chip = (
      <Chip className="acct-chip-owner">
        <Avatar name={o.name} size={22} variant={o.variant} />
        {text}
      </Chip>
    );
    return canEdit ? (
      <button key={c.profile_id} type="button" className="prop-chip-btn" aria-label={text} onClick={() => setEditing(true)}>{chip}</button>
    ) : (
      <span key={c.profile_id}>{chip}</span>
    );
  });
  const afterEdit = async ({ mine, kept, touched }: PropertySaved) => {
    // Les autres propriétaires ont changé aussi : le sélecteur de périmètre les relira.
    forgetSummaries(touched);
    await app.reload();
    // En foyer, la copie retirée était celle de l'adresse : on suit une copie qui reste.
    if (!mine && isFoyer && kept[0]) navigate(propertyPath(`${kept[0].profile_id}:${kept[0].property_id}`), { replace: true });
  };

  const action = (
    <Button variant="primary" icon="pencil" disabled={!canEdit} onClick={() => setUpdating(true)}>Mettre à jour</Button>
  );

  // Ces montants valent pour tout le bien, la part nette pour sa quote-part.
  const whole = share < 1 ? " · bien entier" : "";
  const partNetteInfo = "Part détenue × (valeur − restant dû).";

  const columns: Column<PropertyUpdate>[] = [
    { key: "date", header: "Date", width: "24%", render: (u) => fmtDate(u.date) },
    { key: "valeur", header: <span title="Valeur estimée du bien">Valeur</span>, numeric: true, width: "24%", render: (u) => <Money value={u.estimated_value} currency={app.currency} /> },
    { key: "crd", header: <span title="Capital restant dû">Restant dû</span>, numeric: true, width: "22%", render: (u) => <Money value={statementCrd(u)} currency={app.currency} /> },
    { key: "paye", header: <span title="Valeur nette, en % de la valeur">Net</span>, numeric: true, width: "10%", hideBelow: "sm", render: (u) => <span className="pat-muted">{fmtPct(u.estimated_value > 0 ? ((u.estimated_value - statementCrd(u)) / u.estimated_value) * 100 : 0, { decimals: 0 })}</span> },
    { key: "part", header: <span title={isFoyer && holders.length > 1 ? "Part nette du foyer" : "Ta part nette"}>Part nette</span>, numeric: true, width: "20%", hideBelow: "sm", render: (u) => <Money value={share * (u.estimated_value - statementCrd(u))} currency={app.currency} /> },
  ];

  const loansSection = (
    <LoansSection
      loans={loans}
      currency={app.currency}
      write={loanWrite}
      propertyLabel={property.label}
      crd={crd}
      totalsShown={!!last}
      coOwnerIds={loanCoOwners}
      today={today}
      openAdd={askLoan}
      onSaved={async () => {
        // Un prêt commun est copié chez chaque co-propriétaire.
        if (loanWrite) forgetSummaries([loanWrite.profileId, ...loanCoOwners]);
        await app.reload();
      }}
    />
  );

  return (
    <div className="pat-page">
      <PageHeader
        crumbs={[{ label: "Patrimoine", href: patrimoinePath() }, { label: "Immobilier", href: patrimoinePath({ groupe: "immo" }) }]}
        leading={<span className="acct-tile" aria-hidden="true"><Glyph name="house" size={26} /></span>}
        title={property.label}
        chips={
          <>
            {holderChips}
            {otherChips}
            {/* Le prix d'achat est dans « Achat et réestimation » dès la première estimation. */}
            {!last && <Chip>Acheté <Money value={property.purchase_price} currency={app.currency} /></Chip>}
          </>
        }
        actions={
          <div className="acct-head-right">
            {/* Sans date : celle du jour n'apprend rien, celle de l'estimation est sous « Valeur estimée ». */}
            <div className="label-micro"><WithInfo info={partNetteInfo}>Part nette</WithInfo></div>
            <Money value={net} currency={app.currency} className="acct-value" />
            <div className="acct-head-actions">{editButton}{action}</div>
          </div>
        }
      />

      {!last ? (
        <>
          <EmptyState
            icon="house"
            title="Pas encore d'estimation"
            action={action}
          />
          {loansSection}
        </>
      ) : (
        <>
          <KpiStrip
            items={[
              { label: "Valeur estimée", value: <Money value={value} currency={app.currency} size="lg" />, sub: `au ${fmtDate(last.date)}` },
              {
                label: "Capital restant dû",
                value: <Money value={crd} currency={app.currency} size="lg" />,
                sub: share < 1 ? <>ta part <Money value={share * crd} currency={app.currency} /></> : undefined,
              },
              {
                label: "Capital remboursé",
                value: <Money value={repaid} currency={app.currency} size="lg" />,
                // Avec un prêt, sa date de départ est sous son titre, juste en dessous.
                sub: firstLoan
                  ? whole.replace(" · ", "") || undefined
                  : first && updates.length >= 2 ? `depuis le ${fmtDate(first.date)}${whole}` : "1 seul relevé",
              },
              ...(gainTax != null
                ? [{
                    label: "Net de sortie",
                    value: <Money value={net - gainTax} currency={app.currency} size="lg" />,
                    sub: <>après <Money value={gainTax} currency={app.currency} /> d'impôt</>,
                  }]
                : []),
            ]}
          />
          {loansSection}
          <div className="ui-grid ui-grid--split pat-cols">
            <Card className="ui-span-7">
              {/* « Valeur nette » (valeur − restant dû) et non « Payé » : le chiffre
                  compte la réestimation, pas seulement ce qui a été remboursé. */}
              <CardHeader title={`Valeur nette et restant dû${whole}`} />
              <div className="prop-split">
                <div className="prop-bar" role="img" aria-label={`Valeur nette ${fmtPct(paidPct, { decimals: 0 })}, restant dû ${fmtPct(100 - paidPct, { decimals: 0 })}`}>
                  <i className="prop-equity" style={{ width: `${Math.max(0, Math.min(100, paidPct))}%` }} />
                  <i className="prop-crd" style={{ width: `${Math.max(0, Math.min(100, 100 - paidPct))}%` }} />
                </div>
                <KeyValueList
                  rows={[
                    { label: "Valeur nette", value: <><Money value={value - crd} currency={app.currency} /> · <span className="num">{fmtPct(paidPct, { decimals: 0 })}</span></> },
                    { label: "Restant dû", value: <><Money value={crd} currency={app.currency} /> · <span className="num">{fmtPct(100 - paidPct, { decimals: 0 })}</span></> },
                  ]}
                />
              </div>
            </Card>
            <Card className="ui-span-5">
              <CardHeader title="Achat et réestimation" />
              <KeyValueList
                rows={[
                  { label: "Prix d'achat", value: <Money value={property.purchase_price} currency={app.currency} /> },
                  ...(property.purchase_date ? [{ label: "Date d'achat", value: fmtDate(property.purchase_date) }] : []),
                  ...(property.usage ? [{ label: "Usage", value: USAGE_LABELS[property.usage] }] : []),
                  ...(gainTax != null ? [{ label: "Impôt de plus-value", value: <Money value={gainTax} currency={app.currency} /> }] : []),
                  { label: "Valeur estimée", value: <Money value={value} currency={app.currency} /> },
                  ...(reval != null && first
                    // Le point de départ est une estimation, pas l'achat (l'écart au prix d'achat diffère).
                    ? [{ label: `Depuis l'estimation du ${fmtDate(first.date)}`, value: <Money value={reval} currency={app.currency} signed tone="auto" /> }]
                    : []),
                ]}
              />
            </Card>
          </div>
          <Card>
            <CardHeader title="Historique des estimations" />
            <DataTable columns={columns} rows={updates} rowKey={(u) => u.id} caption="Historique des estimations" />
          </Card>
        </>
      )}

      {updating && editTarget && (
        <PropertyUpdateSheet
          profileId={editTarget.profileId}
          propertyId={editTarget.localId}
          label={property.label}
          last={last}
          statementDates={updates.map((u) => u.date)}
          loanCrd={loans.length ? crd : null}
          coOwnerIds={isFoyer ? coDeclarantIds(app.households ?? [], app.profiles ?? [], editTarget.profileId) : coOwnerIds}
          currency={app.currency}
          onClose={() => setUpdating(false)}
          onSaved={() => void app.reload()}
        />
      )}
      {editing && editTarget && (
        <EditPropertySheet
          profileId={editTarget.profileId}
          propertyId={editTarget.localId}
          label={property.label}
          purchasePrice={property.purchase_price}
          onClose={() => setEditing(false)}
          onSaved={afterEdit}
          onStale={() => void app.reload()}
        />
      )}
    </div>
  );
}
