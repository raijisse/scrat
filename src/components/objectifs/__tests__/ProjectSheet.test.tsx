import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Account, Entry, Project, ProjectPart } from "../../../types";
import { projectsView, type PersonData } from "../../../utils/projects";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { ProjectSheet } from "../ProjectSheet";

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
  it("creating calls add_project then set_project_parts with base_month = last reading month", async () => {
    renderNew();
    type("Nom", "Montre");
    type("Montant", "5000");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2028-12" } });
    type("Déjà de côté", "1000");
    type("Par mois", "200");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    expect(invokeMock.mock.calls[0]).toEqual([
      "add_project", { profileId: "camille", project: { label: "Montre", amount: 5000, month: "2028-12", shared: false, keeps_value: true } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      "set_project_parts",
      {
        profileId: "camille", projectProfileId: "camille", projectId: "p1",
        parts: [{ account_id: "livret-a", base_amount: 1000, base_month: "2026-11", monthly: 200 }],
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
      "update_project", { profileId: "sam", projectId: "cuisine", project: { label: "Cuisine", amount: 12000, month: "2028-06", shared: true, keeps_value: true } },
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
});
