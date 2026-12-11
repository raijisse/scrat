import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Account, DashboardData, Entry, Project, ProjectPart } from "../../../types";
import { monthsBetween, projectsView, type PersonData } from "../../../utils/projects";
import { resaleCurve } from "../../../utils/propertyEquity";
import { todayLocalIso } from "../../../utils/dates";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { ProjectSheet } from "../ProjectSheet";
import { equityOf, saleCopies } from "../useProjectPlans";

const livret = (id: string, label: string): Account => ({
  id, label, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type: "livret_a",
});

/** Camille : Livret A à 22 950 €, relevé de novembre 2026, réserve 20 000 € (Régis's example). */
function camille(parts: ProjectPart[] = []): PersonData {
  const entries: Entry[] = [{ id: "e1", account_id: "livret-a", date: "2026-11-20", contribution: 0, balance: 22950 }];
  return {
    profileId: "camille", accounts: [livret("livret-a", "Livret A")], entries,
    perAccount: [{ account_id: "livret-a", current_balance: 22950, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }],
    projects: [], parts, reserve: 20000,
  };
}
const cuisine: Project = {
  id: "cuisine", label: "Cuisine", amount: 10000, month: "2028-06", shared: true, keeps_value: true, status: "active", done_at: null,
  modified_at: "2026-12-01T00:00:00Z",
};
const sam: PersonData = { profileId: "sam", accounts: [], entries: [], perAccount: [], projects: [cuisine], parts: [], reserve: 0 };

const field = (name: string) => screen.getByRole("textbox", { name });
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const text = () => (document.body.textContent ?? "").replace(/[\s  ]+/g, "");

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: { project?: Project }) => {
    if (cmd === "add_project") return { ...cuisine, id: "p1", ...args.project, shared: false };
    if (cmd === "update_project") return { ...cuisine, ...args.project };
    return [];
  });
});

function renderNew(people = [camille()]) {
  const view = projectsView(people, "2026-12-03");
  return render(
    <ProjectSheet line={null} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={vi.fn()} onSaved={vi.fn()} />,
  );
}

describe("ProjectSheet", () => {
  it("creating calls add_project then set_project_parts, the monthly starting this month", async () => {
    renderNew();
    type("Nom", "Montre");
    type("Montant", "5000");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2028-12" } });
    type("Déjà de côté", "1000");
    type("Par mois", "200");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    expect(invokeMock.mock.calls[0]).toEqual([
      "add_project", { profileId: "camille", project: { label: "Montre", amount: 5000, kind: "other", notary_rate: null, loan: null, sale: null, month: "2028-12", shared: false, keeps_value: true } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      "set_project_parts",
      {
        profileId: "camille", projectProfileId: "camille", projectId: "p1",
        parts: [{ account_id: "livret-a", base_amount: 1000, base_month: todayLocalIso().slice(0, 7), monthly: 200 }],
      },
    ]);
  });

  it("a part above the maximum shows the maximum and saves nothing", () => {
    renderNew();
    type("Nom", "Montre");
    type("Montant", "5000");
    type("Déjà de côté", "3000");
    expect(text()).toContain("2950€auplussurcecompte");
    const save = screen.getByRole("button", { name: "Enregistrer" });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("editing a partner's shared project writes the project at the owner's and the parts at self's", async () => {
    const people = [camille([{ project_profile_id: "sam", project_id: "cuisine", account_id: "livret-a", base_amount: 400, base_month: "2026-11", monthly: 0, modified_at: "" }]), sam];
    const view = projectsView(people, "2026-12-03");
    const line = view.projects.find((l) => l.key === "sam:cuisine")!;
    render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(field("Déjà de côté")).toHaveValue("400");
    expect(screen.queryByRole("checkbox", { name: "À deux" })).toBeNull();
    type("Montant", "12000");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    expect(invokeMock.mock.calls[0]).toEqual([
      "update_project", { profileId: "sam", projectId: "cuisine", project: { label: "Cuisine", amount: 12000, kind: "other", notary_rate: null, loan: null, sale: null, month: "2028-06", shared: true, keeps_value: true } },
    ]);
    expect(invokeMock.mock.calls[1][1]).toMatchObject({ profileId: "camille", projectProfileId: "sam", projectId: "cuisine" });
  });

  it("the date is optional (month: null sent)", async () => {
    renderNew();
    type("Nom", "Voyage");
    type("Montant", "3000");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(invokeMock.mock.calls[0][1]).toMatchObject({ project: { label: "Voyage", month: null } });
  });

  it("drops a part on a deleted account from the rows", async () => {
    const own = { ...cuisine, shared: false, id: "montre", label: "Montre" };
    const parts = [
      { project_profile_id: "camille", project_id: "montre", account_id: "gone", base_amount: 300, base_month: "2026-11", monthly: 50, modified_at: "" },
      { project_profile_id: "camille", project_id: "montre", account_id: "livret-a", base_amount: 200, base_month: "2026-11", monthly: 0, modified_at: "" },
    ];
    const people = [{ ...camille(parts), projects: [own] }];
    const view = projectsView(people, "2026-12-03");
    const line = view.projects.find((l) => l.key === "camille:montre")!;
    render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getAllByRole("combobox", { name: "Compte" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    expect(invokeMock.mock.calls[1][1].parts.map((p: { account_id: string }) => p.account_id)).toEqual(["livret-a"]);
  });

  it("after a failed parts save, retrying updates the created project instead of adding another", async () => {
    let failParts = true;
    invokeMock.mockImplementation(async (cmd: string, args: { project?: Project }) => {
      if (cmd === "add_project") return { ...cuisine, id: "p1", ...args.project, shared: false };
      if (cmd === "update_project") return { ...cuisine, id: "p1", ...args.project };
      if (cmd === "set_project_parts" && failParts) throw new Error("réseau");
      return [];
    });
    renderNew();
    type("Nom", "Voyage");
    type("Montant", "3000");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    failParts = false;
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock.mock.calls.filter((c) => c[0] === "set_project_parts")).toHaveLength(2));
    expect(invokeMock.mock.calls.filter((c) => c[0] === "add_project")).toHaveLength(1);
    expect(invokeMock.mock.calls.find((c) => c[0] === "update_project")![1]).toMatchObject({ profileId: "camille", projectId: "p1" });
  });

  it("offers « À deux » on a new project when there is a partner, and asks before deleting", async () => {
    const people = [camille([{ project_profile_id: "sam", project_id: "cuisine", account_id: "livret-a", base_amount: 400, base_month: "2026-11", monthly: 0, modified_at: "" }]), sam];
    const view = projectsView(people, "2026-12-03");
    const { unmount } = render(<ProjectSheet line={null} person={people[0]} people={people} split={view.people.camille} hasPartner onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "À deux" })).toBeInTheDocument();
    unmount();
    const line = view.projects.find((l) => l.key === "sam:cuisine")!;
    render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(invokeMock).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirmer la suppression" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_project", { profileId: "sam", projectId: "cuisine" }));
  });

  describe("type, funding and pin", () => {
    const tab = (name: string) => screen.getByRole("tab", { name });
    const bien = (share = 1) =>
      ({
        properties: [{ id: "maison", label: "Maison", purchase_price: 300000, share }],
        property_updates: [{ id: "u", property_id: "maison", date: "2026-01-01", estimated_value: 400000, crd: 100000 }],
        loans: [],
      }) as unknown as DashboardData;
    const onProperty = () => {
      renderNew();
      fireEvent.click(tab("Immobilier"));
    };

    it("Immobilier: notary 7,5, « + Revente » and « + Crédit »; Autre and Patrimoine have none of them", () => {
      renderNew();
      expect(tab("Autre")).toHaveAttribute("aria-selected", "true");
      expect(screen.queryByRole("textbox", { name: "Frais de notaire" })).toBeNull();
      expect(screen.queryByRole("button", { name: "+ Crédit" })).toBeNull();
      fireEvent.click(tab("Immobilier"));
      expect(field("Frais de notaire")).toHaveValue("7,5");
      expect(screen.getByRole("button", { name: "+ Revente" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "+ Crédit" })).toBeInTheDocument();
      fireEvent.click(tab("Patrimoine"));
      expect(screen.queryByRole("textbox", { name: "Frais de notaire" })).toBeNull();
      expect(screen.queryByRole("button", { name: "+ Revente" })).toBeNull();
      expect(screen.queryByRole("button", { name: "+ Crédit" })).toBeNull();
      expect(screen.queryByRole("textbox", { name: "Déjà de côté" })).toBeNull();
      expect(field("Montant")).toBeInTheDocument();
    });

    it("a loan of 2 000 / 4 / 25 shows « Emprunt » 378 905 €", () => {
      onProperty();
      fireEvent.click(screen.getByRole("button", { name: "+ Crédit" }));
      type("Mensualité", "2000");
      type("Taux", "4");
      type("Durée", "25");
      expect(text()).toContain("Emprunt378905€");
      fireEvent.click(tab("Montant emprunté"));
      type("Montant emprunté", "378905");
      expect(text()).toContain("Mensualité");
    });

    it("saves an Immobilier project with its loan: exact payload", async () => {
      onProperty();
      type("Nom", "Maison");
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2029-06" } });
      fireEvent.click(screen.getByRole("button", { name: "+ Crédit" }));
      type("Mensualité", "2000");
      type("Taux", "4");
      type("Durée", "25");
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
      expect(invokeMock.mock.calls[0]).toEqual([
        "add_project",
        { profileId: "camille", project: { label: "Maison", amount: null, kind: "property", notary_rate: 0.075, loan: { rate: 0.04, months: 300, payment: 2000, principal: null }, sale: null, month: "2029-06", shared: false, keeps_value: true } },
      ]);
    });

    it("the save stays disabled while the form breaks a server rule", () => {
      renderNew();
      type("Nom", "Voyage");
      expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled(); // Autre sans montant
      fireEvent.click(tab("Immobilier"));
      expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled(); // ni prix ni date
      type("Prix", "300000");
      expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "+ Crédit" }));
      expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled(); // crédit vide
      type("Mensualité", "2000");
      type("Taux", "4");
      type("Durée", "500"); // 500 ans
      expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
      type("Durée", "25");
      expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
    });

    it("a fractional duration in years is stored in rounded months", async () => {
      onProperty();
      type("Nom", "Maison");
      type("Prix", "300000");
      fireEvent.click(screen.getByRole("button", { name: "+ Crédit" }));
      type("Mensualité", "1000");
      type("Taux", "3,25");
      type("Durée", "1,5");
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalled());
      expect(invokeMock.mock.calls[0][1].project).toMatchObject({ amount: 300000, loan: { rate: 0.0325, months: 18, payment: 1000, principal: null } });
    });

    it("« + Revente » lists the properties, shows the resale at the month and sends the sale", async () => {
      const people = [camille()];
      const view = projectsView(people, "2026-12-03");
      render(
        <ProjectSheet line={null} person={people[0]} people={people} split={view.people.camille} hasPartner={false} data={{ camille: bien() }} onClose={vi.fn()} onSaved={vi.fn()} />,
      );
      fireEvent.click(tab("Immobilier"));
      type("Nom", "Maison");
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2029-06" } });
      fireEvent.click(screen.getByRole("button", { name: "+ Revente" }));
      fireEvent.change(screen.getByRole("combobox", { name: "Bien" }), { target: { value: "camille:maison" } });
      expect(text()).toMatch(/Enjuin2029:300000€/);
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalled());
      expect(invokeMock.mock.calls[0][1].project).toMatchObject({ kind: "property", sale: { profile_id: "camille", property_id: "maison" } });
    });

    it("a shared project lists a flat held 50/50 once, with the resale of both copies (as the plan counts it)", async () => {
      const flat = (id: string, label: string, value: number) =>
        ({
          properties: [{ id, label, purchase_price: 300000, share: 0.5 }],
          property_updates: [{ id: `u-${id}`, property_id: id, date: "2026-01-01", estimated_value: value, crd: 100000 }],
          loans: [],
        }) as unknown as DashboardData;
      const data = { camille: flat("appart", "Appart Lyon", 400000), sam: flat("appart-sam", "appart lyon ", 420000) };
      const people = [camille(), { ...sam, projects: [] }];
      const view = projectsView(people, "2026-12-03");
      render(<ProjectSheet line={null} person={people[0]} people={people} split={view.people.camille} hasPartner data={data} onClose={vi.fn()} onSaved={vi.fn()} />);
      fireEvent.click(tab("Immobilier"));
      fireEvent.click(screen.getByRole("checkbox", { name: "À deux" }));
      type("Nom", "Maison");
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2029-06" } });
      fireEvent.click(screen.getByRole("button", { name: "+ Revente" }));
      const select = screen.getByRole("combobox", { name: "Bien" });
      expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Appart Lyon"]);
      expect(select).toHaveValue("camille:appart");
      const today = todayLocalIso();
      const k = monthsBetween(today.slice(0, 7), "2029-06");
      const both = saleCopies({ profile_id: "camille", property_id: "appart" }, true, data)
        .reduce((t, c) => t + resaleCurve(equityOf(c.data), c.propertyId, k, today)[k], 0);
      expect(both).toBeCloseTo(resaleCurve(equityOf(data.camille), "appart", k, today)[k] + resaleCurve(equityOf(data.sam), "appart-sam", k, today)[k], 6);
      expect(text()).toContain(`Enjuin2029:${Math.round(both)}€`);
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalled());
      expect(invokeMock.mock.calls[0][1].project).toMatchObject({ shared: true, sale: { profile_id: "camille", property_id: "appart" } });
    });

    it("a partner's shared project keeps its stored sale (the partner's copy) selected, once", () => {
      const flat = (id: string) =>
        ({
          properties: [{ id, label: "Appart Lyon", purchase_price: 300000, share: 0.5 }],
          property_updates: [{ id: `u-${id}`, property_id: id, date: "2026-01-01", estimated_value: 400000, crd: 100000 }],
          loans: [],
        }) as unknown as DashboardData;
      const data = { camille: flat("appart"), sam: flat("appart-sam") };
      const house: Project = { ...cuisine, id: "maison", label: "Maison", kind: "property", amount: null, notary_rate: 0.075, loan: null, sale: { profile_id: "sam", property_id: "appart-sam" } };
      const people = [camille(), { ...sam, projects: [house] }];
      const view = projectsView(people, "2026-12-03");
      const line = view.projects.find((l) => l.key === "sam:maison")!;
      render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner data={data} onClose={vi.fn()} onSaved={vi.fn()} />);
      const select = screen.getByRole("combobox", { name: "Bien" });
      expect(within(select).getAllByRole("option")).toHaveLength(1);
      expect(select).toHaveValue("sam:appart-sam");
      expect(text()).not.toContain("…");
    });

    it("« + Revente » ignores a property with no share", () => {
      const people = [camille()];
      const view = projectsView(people, "2026-12-03");
      render(
        <ProjectSheet line={null} person={people[0]} people={people} split={view.people.camille} hasPartner={false} data={{ camille: bien(0) }} onClose={vi.fn()} onSaved={vi.fn()} />,
      );
      fireEvent.click(tab("Immobilier"));
      expect(screen.getByRole("button", { name: "+ Revente" })).toBeDisabled();
    });

    it("editing a property project without a price keeps its kind and funding, and an empty amount", async () => {
      const house: Project = {
        ...cuisine, id: "maison", label: "Maison", amount: null, month: "2029-06", shared: false, kind: "property", notary_rate: 0.05,
        loan: { rate: 0.035, months: 240, payment: null, principal: 250000 }, sale: null,
      };
      const people = [{ ...camille(), projects: [house] }];
      const view = projectsView(people, "2026-12-03");
      const line = view.projects.find((l) => l.key === "camille:maison")!;
      render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={vi.fn()} onSaved={vi.fn()} />);
      expect(tab("Immobilier")).toHaveAttribute("aria-selected", "true");
      expect(field("Prix")).toHaveValue("");
      expect(field("Frais de notaire")).toHaveValue("5");
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
      expect(invokeMock.mock.calls[0]).toEqual([
        "update_project",
        { profileId: "camille", projectId: "maison", project: { label: "Maison", amount: null, kind: "property", notary_rate: 0.05, loan: { rate: 0.035, months: 240, payment: null, principal: 250000 }, sale: null, month: "2029-06", shared: false, keeps_value: true } },
      ]);
    });

    it("switching the type to Patrimoine sends null for the funding and no parts call (the server refuses one)", async () => {
      const onClose = vi.fn();
      const people = [camille()];
      const view = projectsView(people, "2026-12-03");
      render(<ProjectSheet line={null} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={onClose} onSaved={vi.fn()} />);
      fireEvent.click(tab("Immobilier"));
      type("Nom", "Cap");
      type("Prix", "300000");
      fireEvent.click(screen.getByRole("button", { name: "+ Crédit" }));
      fireEvent.click(tab("Patrimoine"));
      type("Montant", "900000");
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(invokeMock.mock.calls.map((c) => c[0])).toEqual(["add_project"]);
      expect(invokeMock.mock.calls[0][1].project).toEqual({
        label: "Cap", amount: 900000, kind: "net_worth", notary_rate: null, loan: null, sale: null, month: null, shared: false, keeps_value: true,
      });
    });

    it("saving a Patrimoine project with « En tête » sends the pin, never a parts call", async () => {
      // Comme project_ops.rs : un objectif patrimoine n'a pas de parts.
      invokeMock.mockImplementation(async (cmd: string, args: { project?: Project }) => {
        if (cmd === "update_project") return { ...cuisine, id: "objectif-patrimoine", ...args.project };
        if (cmd === "set_project_parts") throw new Error("Un objectif patrimoine n'a pas de parts");
        return null;
      });
      const goal: Project = { ...cuisine, id: "objectif-patrimoine", label: "Objectif patrimoine", amount: 300000, month: "2032-12", shared: false, kind: "net_worth" };
      const people = [{ ...camille(), projects: [goal] }];
      const view = projectsView(people, "2026-12-03");
      const line = view.projects.find((l) => l.key === "camille:objectif-patrimoine")!;
      const onClose = vi.fn();
      render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={onClose} onSaved={vi.fn()} />);
      fireEvent.click(screen.getByRole("switch", { name: "En tête" }));
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(invokeMock.mock.calls.map((c) => c[0])).toEqual(["update_project", "set_pinned_project"]);
      expect(invokeMock).toHaveBeenCalledWith("set_pinned_project", { profileId: "camille", pin: { project_profile_id: null, project_id: "objectif-patrimoine" } });
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("« Mis de côté » is hidden for a pinned project without parts", () => {
      const own: Project = { ...cuisine, id: "montre", label: "Montre", shared: false };
      const people = [{ ...camille(), projects: [own], pin: { project_profile_id: null, project_id: "montre" } }];
      const view = projectsView(people, "2026-12-03");
      const line = view.projects.find((l) => l.key === "camille:montre")!;
      render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={vi.fn()} onSaved={vi.fn()} />);
      expect(screen.getByRole("switch", { name: "En tête" })).toBeChecked();
      expect(screen.queryByRole("textbox", { name: "Déjà de côté" })).toBeNull();
    });

    it("« En tête » pins the project, then unpins it by turning it off", async () => {
      invokeMock.mockImplementation(async (cmd: string, args: { project?: Project }) => (cmd === "update_project" ? { ...cuisine, id: "montre", ...args.project } : []));
      const own: Project = { ...cuisine, id: "montre", label: "Montre", shared: false };
      const people = [{ ...camille(), projects: [own] }];
      const view = projectsView(people, "2026-12-03");
      const line = view.projects.find((l) => l.key === "camille:montre")!;
      const { unmount } = render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={vi.fn()} onSaved={vi.fn()} />);
      fireEvent.click(screen.getByRole("switch", { name: "En tête" }));
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_pinned_project", { profileId: "camille", pin: { project_profile_id: null, project_id: "montre" } }));
      unmount();
      invokeMock.mockClear();
      const pinned = [{ ...people[0], pin: { project_profile_id: null, project_id: "montre" } }];
      render(<ProjectSheet line={line} person={pinned[0]} people={pinned} split={view.people.camille} hasPartner={false} onClose={vi.fn()} onSaved={vi.fn()} />);
      fireEvent.click(screen.getByRole("switch", { name: "En tête" }));
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_pinned_project", { profileId: "camille", pin: null }));
    });

    it("a shared project stored at the partner's pins with the partner's profile id", async () => {
      const people = [camille(), sam];
      const view = projectsView(people, "2026-12-03");
      const line = view.projects.find((l) => l.key === "sam:cuisine")!;
      render(<ProjectSheet line={line} person={people[0]} people={people} split={view.people.camille} hasPartner onClose={vi.fn()} onSaved={vi.fn()} />);
      fireEvent.click(screen.getByRole("switch", { name: "En tête" }));
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_pinned_project", { profileId: "camille", pin: { project_profile_id: "sam", project_id: "cuisine" } }));
    });

    it("a NEW project with « En tête » on pins the id returned by add_project", async () => {
      renderNew();
      type("Nom", "Voyage");
      type("Montant", "3000");
      fireEvent.click(screen.getByRole("switch", { name: "En tête" }));
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_pinned_project", { profileId: "camille", pin: { project_profile_id: null, project_id: "p1" } }));
    });

    it("a pin failure after a successful save refreshes the list and says so", async () => {
      invokeMock.mockImplementation(async (cmd: string, args: { project?: Project }) => {
        if (cmd === "add_project") return { ...cuisine, id: "p1", ...args.project, shared: false };
        if (cmd === "set_pinned_project") throw new Error("réseau");
        return [];
      });
      const onSaved = vi.fn();
      const onClose = vi.fn();
      const people = [camille()];
      const view = projectsView(people, "2026-12-03");
      render(<ProjectSheet line={null} person={people[0]} people={people} split={view.people.camille} hasPartner={false} onClose={onClose} onSaved={onSaved} />);
      type("Nom", "Voyage");
      type("Montant", "3000");
      fireEvent.click(screen.getByRole("switch", { name: "En tête" }));
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Projet enregistré, pas mis en tête. Réessaie."));
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("rows typed in « Mis de côté » keep the block visible when « En tête » is turned on, and are saved", async () => {
      renderNew();
      type("Nom", "Voyage");
      type("Montant", "3000");
      type("Déjà de côté", "500");
      fireEvent.click(screen.getByRole("switch", { name: "En tête" }));
      expect(field("Déjà de côté")).toHaveValue("500");
      fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
      await waitFor(() => expect(invokeMock.mock.calls.some((c) => c[0] === "set_pinned_project")).toBe(true));
      expect(invokeMock.mock.calls.find((c) => c[0] === "set_project_parts")![1].parts).toEqual([
        { account_id: "livret-a", base_amount: 500, base_month: todayLocalIso().slice(0, 7), monthly: 0 },
      ]);
    });
  });
});
