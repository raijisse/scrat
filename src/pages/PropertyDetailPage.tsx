import { useEffect, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { splitScopedId, useScope, useWriteProfile } from "../ScopeContext";
import { coDeclarantIds } from "../components/patrimoine/coOwners";
import { Avatar, Button, Card, CardHeader, Chip, DataTable, EmptyState, Glyph, KeyValueList, KpiStrip, Money, PageHeader, type Column } from "../components/ui";
import { patrimoinePath, propertyPath } from "../components/shell/routes";
import { PropertyUpdateSheet } from "../components/PropertyForm";
import { useOwners } from "../components/patrimoine/AccountCells";
import { LoansSection } from "../components/patrimoine/LoansSection";
import { EditPropertySheet, type PropertySaved } from "../components/patrimoine/PropertySheets";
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
  const writeId = isFoyer ? null : property.id;
  const me = writeId ? ownerOf(writeId) : "";
  const coOwnerIds = me ? coDeclarantIds(app.households ?? [], app.profiles ?? [], me) : [];

  const holderChips = holders.map((h) => {
    const o = owners(h.profileId);
    return (
      <Chip key={h.profileId} className="acct-chip-owner">
        <Avatar name={o.name} size={22} variant={o.variant} />
        {holders.length > 1 || isFoyer ? `${o.name} · ${fmtPct(h.share * 100, { decimals: 0 })}` : `Ta part : ${fmtPct(h.share * 100, { decimals: 0 })}`}
      </Chip>
    );
  });

  // Modifier le bien (nom, prix, propriétaires) : aussi en foyer, depuis la copie affichée.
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

  const chooseProfile = write.reason === "foyer" ? (
    <Button variant="primary" icon="users" onClick={() => write.chooseProfile(splitScopedId(property.id)?.profileId)}>{write.chooseLabel}</Button>
  ) : undefined;
  const action = write.canWrite && writeId ? (
    <Button variant="primary" icon="pencil" onClick={() => setUpdating(true)}>Mettre à jour</Button>
  ) : chooseProfile ?? (
    <Button variant="primary" icon="pencil" disabled>Mettre à jour</Button>
  );

  const columns: Column<PropertyUpdate>[] = [
    { key: "date", header: "Date", width: "24%", render: (u) => fmtDate(u.date) },
    { key: "valeur", header: <span title="Valeur estimée du bien">Valeur</span>, numeric: true, width: "24%", render: (u) => <Money value={u.estimated_value} currency={app.currency} /> },
    { key: "crd", header: <span title="Capital restant dû">Restant dû</span>, numeric: true, width: "22%", render: (u) => <Money value={statementCrd(u)} currency={app.currency} /> },
    { key: "paye", header: "Payé", numeric: true, width: "10%", hideBelow: "sm", render: (u) => <span className="pat-muted">{fmtPct(u.estimated_value > 0 ? ((u.estimated_value - statementCrd(u)) / u.estimated_value) * 100 : 0, { decimals: 0 })}</span> },
    { key: "part", header: <span title={isFoyer && holders.length > 1 ? "Part nette du foyer" : "Ta part nette"}>Part nette</span>, numeric: true, width: "20%", hideBelow: "sm", render: (u) => <Money value={share * (u.estimated_value - statementCrd(u))} currency={app.currency} /> },
  ];

  const loansSection = (
    <LoansSection
      loans={loans}
      currency={app.currency}
      write={write.canWrite && writeId ? { profileId: me, propertyId: writeId } : null}
      writeBlock={chooseProfile}
      propertyLabel={property.label}
      coOwnerIds={coOwnerIds}
      today={today}
      openAdd={askLoan}
      onSaved={async () => {
        // Un prêt commun est copié chez chaque co-propriétaire.
        forgetSummaries([me, ...coOwnerIds]);
        await app.reload();
      }}
    />
  );

  return (
    <div className="pat-page">
      <PageHeader
        crumbs={[{ label: "Patrimoine", href: patrimoinePath() }, { label: "Immobilier", href: patrimoinePath({ groupe: "immo" }) }, { label: property.label }]}
        leading={<span className="acct-tile" aria-hidden="true"><Glyph name="house" size={26} /></span>}
        title={property.label}
        chips={<>{holderChips}{otherChips}<Chip>Acheté <Money value={property.purchase_price} currency={app.currency} /></Chip></>}
        actions={
          <div className="acct-head-right">
            <div className="label-micro">{last || loans.length ? `Part nette au ${fmtDate(loans.length ? today : last!.date)}` : "Part nette"}</div>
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
            body={loans.length ? "Renseigne la valeur estimée du bien : sa part nette s'ajoute alors au patrimoine." : "Renseigne la valeur estimée du bien et le capital restant dû : la part nette s'ajoute alors au patrimoine."}
            action={action}
          />
          {loansSection}
        </>
      ) : (
        <>
          <KpiStrip
            items={[
              { label: "Valeur estimée", value: <Money value={value} currency={app.currency} size="lg" />, sub: `estimation du ${fmtDate(last.date)}` },
              {
                label: "Capital restant dû",
                value: <Money value={crd} currency={app.currency} size="lg" />,
                sub: share < 1 ? <>dont ta part : <Money value={share * crd} currency={app.currency} /></> : loans.length ? "selon l'échéancier" : "emprunt en cours",
              },
              {
                label: "Capital remboursé",
                value: <Money value={repaid} currency={app.currency} size="lg" />,
                sub: firstLoan
                  ? `depuis le ${fmtDate(firstLoan)}${share < 1 ? " · tout le bien" : ""}`
                  : first && updates.length >= 2 ? `depuis le ${fmtDate(first.date)}${share < 1 ? " · tout le bien" : ""}` : "un seul relevé pour l'instant",
              },
              { label: "Part nette", value: <Money value={net} currency={app.currency} size="lg" />, sub: `quote-part ${fmtPct(share * 100, { decimals: 0 })} × (valeur − restant dû)` },
            ]}
          />
          {loansSection}
          <div className="ui-grid ui-grid--split pat-cols">
            <Card className="ui-span-7">
              <CardHeader title="Payé et restant dû" sub="Pour tout le bien, quelle que soit la quote-part" />
              <div className="prop-split">
                <div className="prop-bar" role="img" aria-label={`Payé ${fmtPct(paidPct, { decimals: 0 })}, restant dû ${fmtPct(100 - paidPct, { decimals: 0 })}`}>
                  <i className="prop-equity" style={{ width: `${Math.max(0, Math.min(100, paidPct))}%` }} />
                  <i className="prop-crd" style={{ width: `${Math.max(0, Math.min(100, 100 - paidPct))}%` }} />
                </div>
                <KeyValueList
                  rows={[
                    { label: "Payé (valeur − restant dû)", value: <><Money value={value - crd} currency={app.currency} /> · <span className="num">{fmtPct(paidPct, { decimals: 0 })}</span></> },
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
                  { label: "Valeur estimée", value: <Money value={value} currency={app.currency} /> },
                  ...(reval != null && first
                    ? [{ label: `Réestimation depuis le ${fmtDate(first.date)}`, value: <Money value={reval} currency={app.currency} signed tone="auto" /> }]
                    : []),
                ]}
              />
              <p className="acct-note">Une valeur de bien est une estimation, pas un prix de vente.</p>
            </Card>
          </div>
          <Card>
            <CardHeader title="Historique des estimations" sub={`${updates.length} relevé${updates.length > 1 ? "s" : ""}`} />
            <DataTable columns={columns} rows={updates} rowKey={(u) => u.id} caption="Historique des estimations" />
          </Card>
        </>
      )}

      {updating && writeId && (
        <PropertyUpdateSheet
          profileId={ownerOf(writeId)}
          propertyId={writeId}
          label={property.label}
          last={last}
          statementDates={updates.map((u) => u.date)}
          loanCrd={loans.length ? crd : null}
          coOwnerIds={coOwnerIds}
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
