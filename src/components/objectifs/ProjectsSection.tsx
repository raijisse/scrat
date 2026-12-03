import { useState } from "react";
import { useWriteProfile } from "../../ScopeContext";
import { ProjectsCard } from "./ProjectsCard";
import { ReserveSheet } from "./ReserveSheet";
import { useProjectsView } from "./useProjectsView";

type Open = { kind: "reserve" } | { kind: "new" } | { kind: "edit"; key: string } | { kind: "done"; key: string } | null;

/** Objectifs, 3e bloc : la carte des projets et ses feuilles. */
export function ProjectsSection({ currency }: { currency?: string }) {
  const { view, people, selfId, isFoyer, refresh } = useProjectsView();
  const write = useWriteProfile();
  const [open, setOpen] = useState<Open>(null);
  const self = people.find((p) => p.profileId === selfId);
  const reserve = isFoyer ? people.reduce((t, p) => t + p.reserve, 0) : (self?.reserve ?? 0);
  const close = () => setOpen(null);

  return (
    <>
      <ProjectsCard
        view={view}
        selfId={selfId}
        isFoyer={isFoyer}
        reserve={reserve}
        write={write}
        currency={currency}
        onNew={() => setOpen({ kind: "new" })}
        onEdit={(key) => setOpen({ kind: "edit", key })}
        onDone={(key) => setOpen({ kind: "done", key })}
        onReserve={() => setOpen({ kind: "reserve" })}
      />
      {open?.kind === "reserve" && <ReserveSheet amount={reserve} profileId={selfId} onClose={close} onSaved={refresh} />}
    </>
  );
}
