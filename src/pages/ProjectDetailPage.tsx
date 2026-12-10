import { useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { useWriteProfile } from "../ScopeContext";
import { BudgetChart, chartMonths } from "../components/objectifs/BudgetChart";
import { Summary } from "../components/objectifs/Hypotheses";
import { ProjectHead } from "../components/objectifs/ProjectHead";
import { ProjectSheet } from "../components/objectifs/ProjectSheet";
import { apportsOf } from "../components/objectifs/projectionModel";
import { useProjectionMembers } from "../components/objectifs/useProjectionMembers";
import { equityOf, saleCopies, usePlansOf } from "../components/objectifs/useProjectPlans";
import { useProjectsView } from "../components/objectifs/useProjectsView";
import { Button, Card, CardHeader, Money, PageHeader } from "../components/ui";
import { todayLocalIso } from "../utils/dates";
import { fmtRate } from "../utils/format";
import type { ProjectPlan } from "../utils/projectPlan";
import { kindOf, monthsBetween, projectKey, ymLabel, type PersonData, type ProjectLine } from "../utils/projects";
import { currentOf } from "../utils/propertyEquity";
import "./ProjectDetailPage.css";

function Row({ label, children, total }: { label: string; children: React.ReactNode; total?: boolean }) {
  return (
    <div className={total ? "pd-fund-row pd-fund-total" : "pd-fund-row"}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * Détail d'un projet (/objectifs/projet/:profileId/:projectId) : le chiffre
 * qui compte, le budget mois après mois, le financement et les hypothèses.
 */
export function ProjectDetailPage() {
  const { profileId = "", projectId = "" } = useParams();
  const pv = useProjectsView();
  const { view, people, data, selfId, incomplete, refresh } = pv;
  const { plans } = usePlansOf(pv);
  const { members } = useProjectionMembers();
  const { currency } = useAppData();
  const write = useWriteProfile();
  const [editing, setEditing] = useState(false);
  const today = todayLocalIso();

  const key = projectKey(profileId, projectId);
  const line: ProjectLine | undefined = view.projects.find((l) => l.key === key);
  const plan: ProjectPlan | undefined = plans[key];
  if (!line || !plan) {
    // Données de l'autre pas encore lues : le projet peut y être rangé, on attend.
    if (incomplete) return <p className="pd-wait">…</p>;
    return <Navigate to="/objectifs" replace />;
  }

  const { project } = line;
  const kind = kindOf(project);
  const k = Math.max(0, monthsBetween(today.slice(0, 7), plan.refMonth));
  const target = project.amount ?? null;

  // Revente au mois visé : la valeur retenue des copies que le plan additionne (quote-part
  // comprise) moins le restant dû, de sorte que « valeur − restant dû » vaut la revente du plan.
  let sale: { value: number; crd: number } | null = null;
  if (kind === "property" && project.sale) {
    const copies = saleCopies(project.sale, project.shared, data);
    if (copies.length > 0) {
      const value = copies.reduce((t, c) => {
        const share = (c.data.properties ?? []).find((p) => p.id === c.propertyId)?.share ?? 1;
        return t + share * currentOf(equityOf(c.data), c.propertyId, today).value;
      }, 0);
      sale = { value, crd: value - plan.resale };
    }
  }

  const summaryMembers = members.map((m) => ({ id: m.id, name: m.name, setting: m.setting, apports: apportsOf(m) }));

  const self: PersonData = people.find((p) => p.profileId === selfId) ?? {
    profileId: selfId, accounts: [], entries: [], perAccount: [], projects: [], parts: [], reserve: 0,
  };
  const loanLine = project.loan && kind === "property" ? project.loan : null;

  return (
    <div className="pd-page">
      <PageHeader
        crumbs={[{ label: "Objectifs", href: "/objectifs" }]}
        eyebrow={project.month ? ymLabel(project.month) : undefined}
        title={project.label}
        actions={
          <Button variant="secondary" icon="pencil" disabled={!write.canWrite} onClick={() => setEditing(true)}>
            Modifier
          </Button>
        }
      />
      <Card>
        <ProjectHead plan={plan} currency={currency} />
        <BudgetChart plan={plan} months={chartMonths(plan, today)} today={today} target={target} currency={currency} />
      </Card>
      {kind === "property" && (
        <Card>
          <CardHeader title="Financement" />
          <dl className="pd-fund">
            {loanLine && (
              <>
                <Row label="Crédit">
                  <Money value={plan.payment} currency={currency} />/mois · {fmtRate(loanLine.rate)} · {loanLine.months} mois
                </Row>
                <Row label="Emprunt"><Money value={plan.principal} currency={currency} /></Row>
              </>
            )}
            <Row label="Apport">
              {sale && (
                <>
                  <Money value={sale.value} currency={currency} /> − <Money value={sale.crd} currency={currency} /> +{" "}
                </>
              )}
              <Money value={plan.savings} currency={currency} />
            </Row>
            <Row label="Frais de notaire"><Money value={plan.notary} currency={currency} /></Row>
            <Row label="Budget d'achat" total><Money value={plan.budget(k)} currency={currency} /></Row>
          </dl>
        </Card>
      )}
      <Link className="pd-rate" to="/patrimoine#projection">
        <Summary members={summaryMembers} currency={currency} />
      </Link>
      {editing && (
        <ProjectSheet
          line={line}
          person={self}
          people={people}
          split={view.people[selfId] ?? { accounts: {}, shortfall: { livrets: 0, byAccount: {} } }}
          hasPartner={people.some((p) => p.profileId !== selfId)}
          onClose={() => setEditing(false)}
          onSaved={refresh}
          currency={currency}
          data={data}
          plans={plans}
        />
      )}
    </div>
  );
}
