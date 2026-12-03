import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Account, Entry, EnvelopeType, Project, ProjectPart } from "../../../types";
import { todayLocalIso } from "../../../utils/dates";
import { projectsView, type PersonData } from "../../../utils/projects";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { FinishProjectSheet } from "../FinishProjectSheet";

const TODAY = todayLocalIso();
const account = (id: string, label: string, envelope_type: EnvelopeType): Account => ({
  id, label, initial_balance: 0, target: 0, color: "", target_history: {}, envelope_type,
});
const part = (owner: string, projectId: string, accountId: string, base: number): ProjectPart => ({
  project_profile_id: owner, project_id: projectId, account_id: accountId, base_amount: base, base_month: TODAY.slice(0, 7), monthly: 0,
  modified_at: "",
});
/** Une personne ; `cash` : espèces du dernier relevé, `value` : valeur du compte (titres compris). */
function person(profileId: string, accounts: { a: Account; value: number; cash: number }[], projects: Project[], parts: ProjectPart[]): PersonData {
  return {
    profileId,
    accounts: accounts.map((x) => x.a),
    entries: accounts.map((x): Entry => ({ id: `e-${x.a.id}`, account_id: x.a.id, date: TODAY, contribution: 0, balance: x.cash })),
    perAccount: accounts.map((x) => ({
      account_id: x.a.id, current_balance: x.value, target: 0, monthly_avg_contribution: 0, monthly_avg_gain: 0, estimated_target_date: null, on_track: true,
    })),
    projects, parts, reserve: 0,
  };
}
const cuisine: Project = {
  id: "cuisine", label: "Cuisine", amount: 1400, month: TODAY.slice(0, 7), shared: true, keeps_value: true, status: "active", done_at: null, modified_at: "",
};
const names = (id: string) => ({ camille: "Camille", sam: "Sam" })[id] ?? id;

function setup(samPea: { value: number; cash: number } | null = null, incomplete = false) {
  const samAccounts = [{ a: account("livret-a", "Livret A", "livret_a"), value: 5000, cash: 5000 }];
  const samParts = [part("sam", "cuisine", "livret-a", 1000)];
  if (samPea) {
    samAccounts.push({ a: account("pea", "PEA", "pea"), ...samPea });
    samParts[0] = part("sam", "cuisine", "pea", 1000);
  }
  const people = [
    person("camille", [{ a: account("livret-a", "Livret A", "livret_a"), value: 3000, cash: 3000 }], [], [part("sam", "cuisine", "livret-a", 400)]),
    person("sam", samAccounts, [cuisine], samParts),
  ];
  const view = projectsView(people, TODAY);
  const line = view.projects.find((l) => l.key === "sam:cuisine")!;
  const onDone = vi.fn();
  render(
    <MemoryRouter>
      <FinishProjectSheet line={line} people={people} split={view.people} names={names} selfId="camille" incomplete={incomplete} onClose={vi.fn()} onDone={onDone} />
    </MemoryRouter>,
  );
  return { onDone };
}

const text = () => (document.body.textContent ?? "").replace(/[\s  ]+/g, "");

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ ...cuisine, status: "done" });
});

describe("FinishProjectSheet", () => {
  it("« Conservé » sends no withdrawal, on the owner", async () => {
    const { onDone } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Conservé" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("finish_project", {
      profileId: "sam", projectId: "cuisine", request: { spent: false, date: TODAY, withdrawals: [] },
    }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("« Dépensé » lists both people's accounts and sends both withdrawals only after « Confirmer »", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Dépensé" }));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(text()).toMatch(/LivretA[−-]400€/);
    expect(text()).toMatch(/LivretA·Sam[−-]1000€/);
    fireEvent.click(screen.getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("finish_project", {
      profileId: "sam", projectId: "cuisine",
      request: {
        spent: true, date: TODAY,
        withdrawals: [
          { profile_id: "camille", account_id: "livret-a", amount: 400 },
          { profile_id: "sam", account_id: "livret-a", amount: 1000 },
        ],
      },
    }));
  });

  it("a shared project cannot be marked spent while the partner's data is missing", () => {
    setup(null, true);
    expect(screen.getByRole("button", { name: "Dépensé" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Conservé" })).toBeEnabled();
  });

  it("a PEA without enough cash shows « Vendre » and disables « Confirmer »", () => {
    setup({ value: 8000, cash: 100 });
    fireEvent.click(screen.getByRole("button", { name: "Dépensé" }));
    expect(text()).toContain("Vendre");
    expect(screen.getByRole("button", { name: "Confirmer" })).toBeDisabled();
  });
});
