import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Project } from "../../../types";
import type { ProjectLine, ProjectsView } from "../../../utils/projects";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { ProjectsCard } from "../ProjectsCard";
import { ReserveSheet } from "../ReserveSheet";

const project = (id: string, amount: number, month: string | null, shared = false): Project => ({
  id, label: id === "montre" ? "Montre" : id, amount, month, shared, keeps_value: true, status: "active", done_at: null,
  modified_at: "2026-12-01T00:00:00Z",
});
const line = (p: Project, o: Partial<ProjectLine> = {}): ProjectLine => ({
  key: `camille:${p.id}`, profileId: "camille", project: p, saved: 0, byPerson: {}, monthly: 0, needed: null, arrival: null,
  late: false, due: false, pinned: false, ...o,
});
const view = (...projects: ProjectLine[]): ProjectsView => ({ projects, people: {} });
const canWrite = { canWrite: true };
const readOnly = { canWrite: false };
/** Texte sans espaces : Money sépare le chiffre et « € » par le CSS. */
const text = () => (document.body.textContent ?? "").replace(/[\s\u202f\u00a0]+/g, "");

const handlers = () => ({ onNew: vi.fn(), onEdit: vi.fn(), onDone: vi.fn(), onReserve: vi.fn() });

beforeEach(() => invokeMock.mockReset());

describe("ProjectsCard", () => {
  it("renders Régis's example: saved over amount, arrival and pace", () => {
    const montre = line(project("montre", 5000, "2028-12"), { saved: 1000, monthly: 167, arrival: "2028-12" });
    render(<ProjectsCard view={view(montre)} selfId="camille" isFoyer={false} reserve={20000} write={canWrite} {...handlers()} />);
    expect(screen.getByRole("heading", { name: "Projets" })).toBeInTheDocument();
    expect(text()).toContain("Montre");
    expect(text()).toContain("1000/5000€");
    expect(text()).toContain("déc.2028·167€/mois");
    expect(text()).toContain("Réserve20000€");
    expect(screen.getByRole("progressbar", { name: "Montre" })).toHaveAttribute("aria-valuenow", "20");
  });

  it("shows the pace alone without an arrival, and the late line", () => {
    const late = line(project("voyage", 5000, "2028-06"), { saved: 1000, monthly: 0, late: true, needed: 170 });
    render(<ProjectsCard view={view(late)} selfId="camille" isFoyer={false} reserve={0} write={canWrite} {...handlers()} />);
    expect(text()).toContain("0€/mois");
    expect(text()).not.toContain("·0€/mois");
    expect(text()).toContain("170€/moispourjuin2028");
  });

  it("shows « Ta part » only in a personal view for a shared project", () => {
    const cuisine = line(project("cuisine", 10000, "2028-06", true), { key: "sam:cuisine", profileId: "sam", saved: 1400, byPerson: { sam: 1000, camille: 400 } });
    const { unmount } = render(<ProjectsCard view={view(cuisine)} selfId="camille" isFoyer={false} reserve={0} write={canWrite} {...handlers()} />);
    expect(text()).toContain("Tapart400€");
    unmount();
    render(<ProjectsCard view={view(cuisine)} selfId="camille" isFoyer reserve={0} write={readOnly} {...handlers()} />);
    expect(text()).not.toContain("Tapart");
  });

  it("asks « C'est fait ? » on a due project, and opens edit, new and reserve", () => {
    const h = handlers();
    const due = line(project("montre", 5000, "2026-12"), { saved: 5000, due: true });
    render(<ProjectsCard view={view(due)} selfId="camille" isFoyer={false} reserve={20000} write={canWrite} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "C'est fait ?" }));
    expect(h.onDone).toHaveBeenCalledWith("camille:montre");
    fireEvent.click(screen.getByRole("button", { name: "Montre" }));
    expect(h.onEdit).toHaveBeenCalledWith("camille:montre");
    fireEvent.click(screen.getByRole("button", { name: "Nouveau projet" }));
    expect(h.onNew).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Réserve/ }));
    expect(h.onReserve).toHaveBeenCalled();
  });

  it("has no button when writing is not possible", () => {
    const due = line(project("montre", 5000, "2026-12"), { saved: 5000, due: true });
    render(<ProjectsCard view={view(due)} selfId="camille" isFoyer reserve={20000} write={readOnly} {...handlers()} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(text()).toContain("Réserve20000€");
  });

  it("empty: the title, the reserve and « Nouveau projet », so a reserve can be set or lowered before any project", () => {
    const h = handlers();
    const { unmount } = render(<ProjectsCard view={view()} selfId="camille" isFoyer={false} reserve={20000} write={canWrite} {...h} />);
    expect(screen.getByRole("heading", { name: "Projets" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Réserve/ }));
    expect(h.onReserve).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Nouveau projet" })).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    unmount();
    render(<ProjectsCard view={view()} selfId="camille" isFoyer reserve={0} write={readOnly} {...handlers()} />);
    expect(text()).not.toContain("Réserve");
  });
});

describe("ReserveSheet", () => {
  it("calls set_project_reserve with the typed amount", async () => {
    invokeMock.mockResolvedValue(15000);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<ReserveSheet amount={20000} profileId="camille" onClose={onClose} onSaved={onSaved} />);
    const input = screen.getByRole("textbox", { name: "Réserve" });
    expect(input).toHaveValue("20000");
    fireEvent.change(input, { target: { value: "15 000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_project_reserve", { profileId: "camille", amount: 15000 }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
  });
});
