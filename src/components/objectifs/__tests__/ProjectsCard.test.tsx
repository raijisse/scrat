import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Account, Project } from "../../../types";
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

  it("lists the pinned house before the earlier watch", () => {
    const maison = house();
    const montre = project("montre", 5000, "2027-01");
    const person = { profileId: "camille", accounts: [], entries: [], perAccount: [], projects: [montre, maison], parts: [], reserve: 0 } as unknown as PersonData;
    const v = projectsView([person], "2026-12-10", new Set(["camille:maison"]));
    expect(v.projects.map((l) => l.key)).toEqual(["camille:maison", "camille:montre"]);
    render(<ProjectsCard view={v} plans={{ "camille:maison": mk({ price: 600_000, month: "2029-06" }) }} selfId="camille" isFoyer={false} reserve={0} write={canWrite} {...handlers()} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Maison");
    expect(rows[1]).toHaveTextContent("Montre");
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

  it("a property with price and date: gathered / objective, gauge, saving per month · date, budget today / price", () => {
    render1([line(house())], { "camille:maison": mk({ price: 600_000, month: "2029-06", idle: flat(200_000) }) });
    expect(text()).toContain("250k€/266k€");
    expect(screen.getByRole("progressbar", { name: "Maison" })).toHaveAttribute("aria-valuenow", "94");
    expect(text()).toContain("540€/mois·juin2029");
    expect(text()).toContain("Budgetaujourd'hui≈585k€/600k€");
    expect(text()).not.toMatch(/Ilmanque|Çapasse|Crédit|Fraisdenotaire/);
  });
  it("a property with a date only: the date, no gauge, budget today alone", () => {
    render1([line({ ...house(), amount: null })], { "camille:maison": mk({ month: "2029-06" }) });
    expect(text()).toContain("juin2029");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(text()).toMatch(/Budgetaujourd'hui≈\d+k€(?!\/)/);
  });
  it("a property with a price only: the possible date and the rhythm", () => {
    const savings = Array.from({ length: 1201 }, (_, k) => 150_000 + 2_000 * k);
    render1([line({ ...house(), month: null })], { "camille:maison": mk({ price: 600_000, savings }) });
    expect(text()).toContain("oct.2029·2000€/mois");
  });
  it("a loan covering everything: full gauge, no saving per month", () => {
    render1([line({ ...house(), amount: 300_000 })], { "camille:maison": mk({ price: 300_000, month: "2029-06" }) });
    expect(screen.getByRole("progressbar", { name: "Maison" })).toHaveAttribute("aria-valuenow", "100");
    expect(text()).not.toContain("€/mois·");
  });
  it("a net worth goal: today / amount, gauge, saving per month · date", () => {
    const p = line({ ...project("objectif-patrimoine", 250_000, "2033-12"), label: "Objectif patrimoine", kind: "net_worth" }, { key: "camille:objectif-patrimoine" });
    render1([p], { "camille:objectif-patrimoine": mk({ price: 250_000, month: "2033-12", loan: null, notaryRate: 0, savings: flat(100_000), idle: flat(100_000), resale: [] }) });
    expect(text()).toContain("100k€/250k€");
    expect(text()).toContain("1790€/mois·déc.2033");
    expect(text()).not.toContain("Budget");
  });
  it("a pinned other project: what it receives over its amount, not its parts only, no head", () => {
    const montre = line(project("montre", 5000, "2028-12"), { pinned: true, saved: 1000, monthly: 167 });
    render1([montre], { "camille:montre": mk({ price: 5000, month: "2028-12", loan: null, notaryRate: 0, savings: flat(3000), idle: flat(3000), resale: [] }) });
    expect(text()).toContain("3000/5000€");
    expect(text()).not.toMatch(/Ilmanque|Çapasse/);
  });
  it("no date, nothing to show: no « 0 €/mois » line", () => {
    render1([line({ ...house(), month: null, amount: 900_000 })], { "camille:maison": mk({ price: 900_000, savings: flat(0), resale: [] }) });
    expect(text()).not.toContain("/mois");
  });
  it("a shared net_worth line and a shared property line in profile view show no « Ta part »; a shared pinned Autre still does", () => {
    const shared = { byPerson: { sam: 1000, camille: 0 } };
    const nw = line({ ...project("objectif-patrimoine", 250_000, "2033-12", true), label: "Objectif patrimoine", kind: "net_worth" }, { key: "camille:objectif-patrimoine", ...shared });
    const maison = line({ ...house(), shared: true }, shared);
    const { unmount } = render1([nw, maison], {
      "camille:objectif-patrimoine": mk({ price: 250_000, month: "2033-12", loan: null, notaryRate: 0 }),
      "camille:maison": mk({ price: 600_000, month: "2029-06" }),
    });
    expect(text()).not.toContain("Tapart");
    unmount();
    const montre = line(project("montre", 5000, "2028-12", true), { pinned: true, byPerson: { sam: 600, camille: 400 } });
    render1([montre], { "camille:montre": mk({ price: 5000, month: "2028-12", loan: null, notaryRate: 0, savings: flat(3000), idle: flat(3000), resale: [] }) });
    expect(text()).toContain("Tapart400€");
  });
  const growing = Array.from({ length: 1201 }, (_, k) => 150_000 + 2_000 * k);
  it("a property with neither price nor date: no rhythm line", () => {
    render1([line({ ...house(), month: null, amount: null })], { "camille:maison": mk({ savings: growing }) });
    expect(text()).not.toContain("/mois");
  });
  it("a net worth without amount and without date: today's measure alone, no gauge, no /mois", () => {
    const p = line({ ...project("objectif-patrimoine", 0, null), amount: null, label: "Objectif patrimoine", kind: "net_worth" }, { key: "camille:objectif-patrimoine" });
    render1([p], { "camille:objectif-patrimoine": mk({ loan: null, notaryRate: 0, savings: growing, idle: flat(100_000), resale: [] }) });
    expect(text()).toContain("150k€");
    expect(text()).not.toContain("/");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(text()).not.toContain("/mois");
  });
  it("a net worth with an amount and no date: possible date · rhythm", () => {
    const p = line({ ...project("objectif-patrimoine", 250_000, null), label: "Objectif patrimoine", kind: "net_worth" }, { key: "camille:objectif-patrimoine" });
    render1([p], { "camille:objectif-patrimoine": mk({ price: 250_000, loan: null, notaryRate: 0, savings: growing, idle: flat(150_000), resale: [] }) });
    expect(text()).toContain("févr.2031·2000€/mois");
  });
  it("an engine line without its plan yet: « … », no figure", () => {
    render1([line(house())], {});
    expect(text()).toContain("…");
    expect(screen.queryByRole("progressbar")).toBeNull();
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
    expect(text()).not.toMatch(/Ilmanque|Crédit|Apport|Budget/);
  });
});

describe("ReserveSheet", () => {
  it("calls set_project_reserve with the typed amount", async () => {
    invokeMock.mockResolvedValue(15000);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<ReserveSheet amount={20000} profileId="camille" accounts={[]} onClose={onClose} onSaved={onSaved} />);
    const input = screen.getByRole("textbox", { name: "Réserve" });
    expect(input).toHaveValue("20000");
    fireEvent.change(input, { target: { value: "15 000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_project_reserve", { profileId: "camille", amount: 15000 }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalledWith("set_account_for_projects", expect.anything());
  });

  const account = (id: string, label: string, envelope_type: Account["envelope_type"], for_projects?: boolean | null) =>
    ({ id, label, envelope_type, for_projects, initial_balance: 0, target: 0, color: "", target_history: {} }) as Account;

  it("the accounts for projects are ticked, a PER not; only a change is written, back to its type as null", async () => {
    invokeMock.mockResolvedValue(true);
    const accounts = [account("pea", "PEA", "pea"), account("per", "PER", "per"), account("av", "Assurance vie", "assurance_vie", false)];
    render(<ReserveSheet amount={20000} profileId="camille" accounts={accounts} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByRole("group", { name: "Pour les projets" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "PEA" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "PER" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Assurance vie" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "PER" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Assurance vie" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    expect(invokeMock).toHaveBeenCalledWith("set_account_for_projects", { profileId: "camille", accountId: "per", forProjects: true });
    // L'assurance vie revient à son type (oui) : plus de choix stocké.
    expect(invokeMock).toHaveBeenCalledWith("set_account_for_projects", { profileId: "camille", accountId: "av", forProjects: null });
    expect(invokeMock).not.toHaveBeenCalledWith("set_project_reserve", expect.anything());
  });
});

describe("ProjectsCard, accounts out of projects", () => {
  it("names the one account beside the reserve, counts several, and shows them read-only too", () => {
    const { unmount } = render(<ProjectsCard view={view()} selfId="camille" isFoyer={false} reserve={20000} outside={["PER"]} write={canWrite} {...handlers()} />);
    expect(screen.getByRole("button", { name: /Réserve/ })).toHaveTextContent(/\+ PER$/);
    unmount();
    render(<ProjectsCard view={view()} selfId="camille" isFoyer reserve={0} outside={["PER", "PER Eva"]} write={readOnly} {...handlers()} />);
    expect(text()).toContain("Réserve0€+2comptes");
  });
});
