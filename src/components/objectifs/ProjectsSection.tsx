import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { useWriteProfile } from "../../ScopeContext";
import { forProjects, type PersonData } from "../../utils/projects";
import { FinishProjectSheet } from "./FinishProjectSheet";
import { ProjectSheet } from "./ProjectSheet";
import { ProjectsCard } from "./ProjectsCard";
import { ReserveSheet } from "./ReserveSheet";
import { usePlansOf } from "./useProjectPlans";
import { useProjectsView } from "./useProjectsView";

type Open = { kind: "reserve" } | { kind: "new" } | { kind: "edit"; key: string } | { kind: "done"; key: string } | null;

/** Objectifs, 3e bloc : la carte des projets et ses feuilles. */
export function ProjectsSection({ currency }: { currency?: string }) {
  const pv = useProjectsView();
  const { view, people, data, selfId, isFoyer, incomplete, refresh } = pv;
  const { plans } = usePlansOf(pv);
  const navigate = useNavigate();
  const write = useWriteProfile();
  const { profiles } = useAppData();
  const names = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  const [open, setOpen] = useState<Open>(null);
  const self: PersonData = people.find((p) => p.profileId === selfId) ?? {
    profileId: selfId, accounts: [], entries: [], perAccount: [], projects: [], parts: [], reserve: 0,
  };
  const reserve = isFoyer ? people.reduce((t, p) => t + p.reserve, 0) : self.reserve;
  const outside = (isFoyer ? people : [self]).flatMap((p) => p.accounts.filter((a) => !forProjects(a)).map((a) => a.label));
  const close = () => setOpen(null);
  const split = view.people[selfId] ?? { accounts: {}, shortfall: { livrets: 0, byAccount: {} } };
  const hasPartner = people.some((p) => p.profileId !== selfId);
  const editing = open?.kind === "edit" ? view.projects.find((l) => l.key === open.key) ?? null : null;
  const finishing = open?.kind === "done" ? view.projects.find((l) => l.key === open.key) ?? null : null;

  return (
    <>
      <ProjectsCard
        view={view}
        plans={plans}
        onOpen={(l) => navigate(`/objectifs/projet/${l.profileId}/${l.project.id}`)}
        selfId={selfId}
        isFoyer={isFoyer}
        reserve={reserve}
        outside={outside}
        write={write}
        currency={currency}
        onNew={() => setOpen({ kind: "new" })}
        onEdit={(key) => setOpen({ kind: "edit", key })}
        onDone={(key) => setOpen({ kind: "done", key })}
        onReserve={() => setOpen({ kind: "reserve" })}
      />
      {open?.kind === "reserve" && <ReserveSheet amount={reserve} profileId={selfId} accounts={self.accounts} onClose={close} onSaved={refresh} />}
      {(open?.kind === "new" || editing) && (
        <ProjectSheet
          line={editing}
          person={self}
          people={people}
          split={split}
          hasPartner={hasPartner}
          onClose={close}
          onSaved={refresh}
          currency={currency}
          data={data}
          plans={plans}
        />
      )}
      {finishing && (
        <FinishProjectSheet
          line={finishing}
          people={people}
          split={view.people}
          names={names}
          selfId={selfId}
          incomplete={incomplete}
          onClose={close}
          onDone={refresh}
          currency={currency}
        />
      )}
    </>
  );
}
