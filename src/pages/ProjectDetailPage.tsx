import { useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useAppData } from "../AppDataContext";
import { useWriteProfile } from "../ScopeContext";
import { BudgetChart, chartMonths } from "../components/objectifs/BudgetChart";
import { FinishProjectSheet } from "../components/objectifs/FinishProjectSheet";
import { Summary } from "../components/objectifs/Hypotheses";
import { ProjectFunding } from "../components/objectifs/ProjectFunding";
import { ProjectHead } from "../components/objectifs/ProjectHead";
import { ProjectSheet } from "../components/objectifs/ProjectSheet";
import { apportsOf } from "../components/objectifs/projectionModel";
import { useProjectionMembers } from "../components/objectifs/useProjectionMembers";
import { equityOf, saleCopies, usePlansOf } from "../components/objectifs/useProjectPlans";
import { useProjectsView } from "../components/objectifs/useProjectsView";
import { Button, Card, PageHeader } from "../components/ui";
import { todayLocalIso } from "../utils/dates";
import type { ProjectPlan } from "../utils/projectPlan";
import { kindOf, monthsBetween, projectKey, ymLabel, type PersonData, type ProjectLine } from "../utils/projects";
import { currentOf, resaleCurve } from "../utils/propertyEquity";
import "./ProjectDetailPage.css";

/**
 * Détail d'un projet (/objectifs/projet/:profileId/:projectId) : le chiffre
 * qui compte, le budget mois après mois et les hypothèses. Un projet
 * Immobilier montre son financement (crédit, revente, épargne) face au prix.
 */
export function ProjectDetailPage() {
  const { profileId = "", projectId = "" } = useParams();
  const pv = useProjectsView();
  const { view, people, data, selfId, incomplete, refresh } = pv;
  const { plans } = usePlansOf(pv);
  const { members } = useProjectionMembers();
  const { currency, profiles } = useAppData();
  const write = useWriteProfile();
  const [editing, setEditing] = useState(false);
  const [finishing, setFinishing] = useState(false);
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
  // Une copie à capitaux propres négatifs (revente ramenée à 0) ne se détaille pas : le total seul.
  let sale: { value: number; crd: number } | null = null;
  let clamped = false;
  if (kind === "property" && project.sale) {
    const copies = saleCopies(project.sale, project.shared, data);
    let value = 0;
    for (const c of copies) {
      const eq = equityOf(c.data);
      const share = (c.data.properties ?? []).find((p) => p.id === c.propertyId)?.share ?? 1;
      const held = share * currentOf(eq, c.propertyId, today).value;
      value += held;
      if (held > 0 && resaleCurve(eq, c.propertyId, k, today)[k] === 0) clamped = true;
    }
    if (copies.length > 0 && !clamped) sale = { value, crd: value - plan.resale };
  }

  const summaryMembers = members.map((m) => ({ id: m.id, name: m.name, setting: m.setting, apports: apportsOf(m) }));

  const who = { selfId, nameOf: (id: string) => profiles.find((p) => p.id === id)?.name ?? id };

  const self: PersonData = people.find((p) => p.profileId === selfId) ?? {
    profileId: selfId, accounts: [], entries: [], perAccount: [], projects: [], parts: [], reserve: 0,
  };

  return (
    <div className="pd-page">
      <PageHeader
        crumbs={[{ label: "Objectifs", href: "/objectifs" }]}
        eyebrow={project.month ? ymLabel(project.month) : undefined}
        title={project.label}
        actions={
          <>
            {line.due && write.canWrite && (
              <Button variant="primary" onClick={() => setFinishing(true)}>
                C'est fait ?
              </Button>
            )}
            <Button variant="secondary" icon="pencil" disabled={!write.canWrite} onClick={() => setEditing(true)}>
              Modifier
            </Button>
          </>
        }
      />
      <Card>
        {kind === "property" ? (
          <ProjectFunding project={project} plan={plan} k={k} sale={sale} currency={currency} who={who} />
        ) : (
          <ProjectHead plan={plan} currency={currency} who={who} />
        )}
        <BudgetChart plan={plan} months={chartMonths(plan, today)} today={today} target={target} currency={currency} />
      </Card>
      {summaryMembers.length > 0 && (
        <Link className="pd-rate" to="/patrimoine#projection">
          <Summary members={summaryMembers} currency={currency} />
        </Link>
      )}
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
      {finishing && (
        <FinishProjectSheet
          line={line}
          people={people}
          split={view.people}
          names={(id) => profiles.find((p) => p.id === id)?.name ?? id}
          selfId={selfId}
          incomplete={incomplete}
          onClose={() => setFinishing(false)}
          onDone={refresh}
          currency={currency}
        />
      )}
    </div>
  );
}
