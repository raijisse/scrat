import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Project } from "../../../types";
import { projectsView, type PersonData, type ProjectLine, type ProjectsView } from "../../../utils/projects";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { projectPlan } from "../../../utils/projectPlan";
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

describe("ProjectsCard, second engine", () => {
  const flat = (v: number) => Array.from({ length: 1201 }, () => v);
  const mk = (o: Partial<Parameters<typeof projectPlan>[0]>) =>
    projectPlan({ price: null, month: null, notaryRate: 0.075, loan: { rate: 0.04, months: 300, payment: 2000, principal: null }, savings: flat(200_000), resale: flat(50_000), today: "2026-12-10", ...o });
  const house = (): Project => ({ ...project("maison", 600_000, "2029-06"), label: "Maison", kind: "property", loan: { rate: 0.04, months: 300, payment: 2000, principal: null } });
  const render1 = (lines: ProjectLine[], plans: Record<string, ReturnType<typeof mk>>, onOpen = vi.fn()) =>
    render(<ProjectsCard view={view(...lines)} plans={plans} selfId="camille" isFoyer={false} reserve={0} write={canWrite} onOpen={onOpen} {...handlers()} />);

  it("lists the pinned house before the earlier watch, with head, credit, contribution and notary", () => {
    const maison = house();
    const montre = project("montre", 5000, "2027-01");
    const person = { profileId: "camille", accounts: [], entries: [], perAccount: [], projects: [montre, maison], parts: [], reserve: 0 } as unknown as PersonData;
    const v = projectsView([person], "2026-12-10", new Set(["camille:maison"]));
    expect(v.projects.map((l) => l.key)).toEqual(["camille:maison", "camille:montre"]);
    render(<ProjectsCard view={v} plans={{ "camille:maison": mk({ price: 600_000, month: "2029-06" }) }} selfId="camille" isFoyer={false} reserve={0} write={canWrite} {...handlers()} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Maison");
    expect(rows[1]).toHaveTextContent("Montre");
    expect(text()).toContain("Ilmanque15k€");
    expect(text()).not.toContain("Épargneenplus");
    expect(text()).toContain("Crédit2000€/mois·4%·25ans");
    expect(text()).toContain("Apport250k€");
    expect(text()).toContain("Fraisdenotaire45k€");
    expect(text()).toContain("juin2029");
  });

  it("tapping a property, a net_worth or a pinned line opens its page; others open the sheet", () => {
    const onOpen = vi.fn();
    const h = handlers();
    const maison = line(house(), { pinned: true });
    const patrimoine = line({ ...project("objectif-patrimoine", 250_000, null), label: "Objectif patrimoine", kind: "net_worth" }, { key: "camille:objectif-patrimoine" });
    const montre = line({ ...project("montre", 5000, "2028-12"), label: "Montre" });
    render(<ProjectsCard view={view(maison, patrimoine, montre)} plans={{ "camille:maison": mk({ price: 600_000, month: "2029-06" }), "camille:objectif-patrimoine": mk({ price: 250_000, loan: null, notaryRate: 0 }) }}
      selfId="camille" isFoyer={false} reserve={0} write={canWrite} onOpen={onOpen} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "Maison" }));
    expect(onOpen).toHaveBeenCalledWith(maison);
    fireEvent.click(screen.getByRole("button", { name: "Objectif patrimoine" }));
    expect(onOpen).toHaveBeenCalledWith(patrimoine);
    fireEvent.click(screen.getByRole("button", { name: "Montre" }));
    expect(h.onEdit).toHaveBeenCalledWith("camille:montre");
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("a net_worth line: measure over amount and the possible date", () => {
    const p = line({ ...project("objectif-patrimoine", 250_000, null), label: "Objectif patrimoine", kind: "net_worth" }, { key: "camille:objectif-patrimoine" });
    render1([p], { "camille:objectif-patrimoine": mk({ price: 250_000, loan: null, notaryRate: 0, savings: flat(260_000), resale: [] }) });
    expect(text()).toContain("260k€/250k€");
    expect(text()).toContain("déc.2026");
  });

  it("a property line with a price: a gauge of the contribution gathered today over what is needed", () => {
    render1([line(house())], { "camille:maison": mk({ price: 600_000, month: "2029-06" }) });
    // 250 k€ (épargne + revente) sur 645 k€ − 378 905 € d'emprunt.
    expect(screen.getByRole("progressbar", { name: "Maison" })).toHaveAttribute("aria-valuenow", "94");
    expect(text()).toContain("Apportréuni250k€sur266k€");
  });

  it("a property line with a date only: no gauge, the purchase budget says it all", () => {
    render1([line({ ...house(), amount: null })], { "camille:maison": mk({ month: "2029-06" }) });
    expect(text()).toContain("Budgetd'achat");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("a net_worth line: today's measure over the amount, in the figure and the gauge", () => {
    const p = line({ ...project("objectif-patrimoine", 250_000, "2040-12"), label: "Objectif patrimoine", kind: "net_worth" }, { key: "camille:objectif-patrimoine" });
    const savings = Array.from({ length: 1201 }, (_, k) => 100_000 + 1_000 * k);
    render1([p], { "camille:objectif-patrimoine": mk({ price: 250_000, month: "2040-12", loan: null, notaryRate: 0, savings, resale: [] }) });
    expect(text()).toContain("100k€/250k€");
    expect(screen.getByRole("progressbar", { name: "Objectif patrimoine" })).toHaveAttribute("aria-valuenow", "40");
    expect(text()).not.toContain("sur");
  });

  it("a pinned « other » line keeps its rows and adds the head", () => {
    const montre = line(project("montre", 5000, "2028-12"), { pinned: true, saved: 1000, monthly: 167 });
    render1([montre], { "camille:montre": mk({ price: 5000, month: "2028-12", loan: null, notaryRate: 0, savings: flat(1000), resale: [] }) });
    expect(text()).toContain("1000/5000€");
    expect(text()).toContain("Ilmanque");
  });

  it("a pinned « other » line without parts: the head only, no gauge nor « 0 €/mois »", () => {
    const montre = line(project("montre", 5000, "2028-12"), { pinned: true });
    render1([montre], { "camille:montre": mk({ price: 5000, month: "2028-12", loan: null, notaryRate: 0, savings: flat(9000), resale: [] }) });
    expect(text()).toContain("Çapasse");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(text()).not.toContain("/mois");
  });

  it("a due property line asks « C'est fait ? » like the other lines, and only when writing is possible", () => {
    const h = handlers();
    const maison = line(house(), { pinned: true, due: true });
    const plans = { "camille:maison": mk({ price: 600_000, month: "2029-06" }) };
    const { unmount } = render(<ProjectsCard view={view(maison)} plans={plans} selfId="camille" isFoyer={false} reserve={0} write={canWrite} onOpen={vi.fn()} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "C'est fait ?" }));
    expect(h.onDone).toHaveBeenCalledWith("camille:maison");
    unmount();
    render(<ProjectsCard view={view(maison)} plans={plans} selfId="camille" isFoyer reserve={0} write={readOnly} onOpen={vi.fn()} {...handlers()} />);
    expect(screen.queryByRole("button", { name: "C'est fait ?" })).toBeNull();
  });

  it("shows « … » for a line without a plan while the data is incomplete, never a partial figure", () => {
    const maison = line(house(), { pinned: true });
    render1([maison], {});
    expect(text()).toContain("…");
    expect(text()).not.toContain("Ilmanque");
    expect(text()).not.toContain("Crédit");
    expect(text()).not.toContain("Apport");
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
