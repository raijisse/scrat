import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Available, ProjectPlan } from "../../../utils/projects";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

import { ProjectsCard } from "../ProjectsCard";
import { ProjectSheet } from "../ProjectSheet";
import { ReserveSheet } from "../ReserveSheet";
import { ToastProvider } from "../../ui";

const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]/g, "");
const PEOPLE = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];

const available: Available = {
  total: 99_179, livrets: 44_238, placements: 54_941, reserve: 10_000, blocked: 16_861,
  byOwner: { camille: 64_410, sam: 34_769 },
  excluded: [{ accountId: "camille:per", owner: "camille", label: "PER Linxea", value: 6_620, reason: "retraite" }],
};
const plan = (over: Partial<ProjectPlan> & { id: string; label: string; amount: number; month: string; shared?: boolean; owner?: string }): ProjectPlan => ({
  project: { id: over.id, label: over.label, amount: over.amount, month: over.month, shared: over.shared ?? false, keeps_value: false, owner: over.owner ?? "camille" },
  past: false, due: over.amount, lines: [], tax: 0, short: 0, shares: [{ owner: over.owner ?? "camille", net: over.amount }],
  margin: 10_000, effort: null, excluded: [], ...over,
});
const plans: ProjectPlan[] = [
  plan({ id: "sam:voiture", label: "Voiture", amount: 15_000, month: "2027-09", owner: "sam" }),
  plan({
    id: "camille:apport", label: "Apport maison", amount: 100_000, month: "2028-03", shared: true, tax: 2_140,
    lines: [
      { accountId: "camille:livret", owner: "camille", label: "Livret A", gross: 18_481, tax: 0 },
      { accountId: "camille:pea", owner: "camille", label: "PEA", gross: 21_769, tax: 816 },
    ],
    shares: [{ owner: "camille", net: 69_285 }, { owner: "sam", net: 30_715 }],
    excluded: [{ accountId: "camille:per", owner: "camille", label: "PER Linxea", value: 6_620, reason: "retraite" }],
  }),
  plan({ id: "camille:mariage", label: "Mariage", amount: 30_000, month: "2028-09", shared: true, short: 4_862, effort: 230, tax: 647 }),
];

const renderCard = (over: Partial<Parameters<typeof ProjectsCard>[0]> = {}) =>
  render(
    <MemoryRouter>
      <ProjectsCard available={available} plans={plans} people={PEOPLE} isFoyer currency="EUR" {...over} />
    </MemoryRouter>,
  );

describe("carte Projets", () => {
  it("le disponible aujourd'hui, net d'impôt, et la part de chacun", () => {
    renderCard();
    const card = screen.getByRole("heading", { name: "Projets" }).closest("section") as HTMLElement;
    expect(flat(within(card).getByText("Disponible aujourd'hui").parentElement!.textContent)).toMatch(/99179€/);
    expect(flat(card.textContent)).toMatch(/64410€/);
    expect(flat(card.textContent)).toMatch(/Réserve10000€/);
  });

  it("une ligne par projet, dans l'ordre : sa date avec l'année, son statut", () => {
    renderCard();
    const rows = screen.getAllByRole("button", { name: /^(Voiture|Apport maison|Mariage)/ });
    expect(rows.map((r) => r.getAttribute("aria-label")?.split(",")[0])).toEqual(["Voiture", "Apport maison", "Mariage"]);
    expect(flat(rows[0].textContent)).toMatch(/sept\.2027/);
    expect(rows[1]).toHaveTextContent(/Couvert/);
    expect(flat(rows[2].textContent)).toMatch(/Ilmanque4862€/);
  });

  it("la fiche : le verdict, la part de chacun, d'où vient l'argent, ce qui n'est pas compté", () => {
    const onEdit = vi.fn();
    renderCard({ onEdit });
    fireEvent.click(screen.getByRole("button", { name: /^Apport maison/ }));
    const sheet = screen.getByRole("dialog", { name: "Apport maison" });
    expect(sheet).toHaveTextContent("Couvert");
    expect(flat(sheet.textContent)).toMatch(/Camille69285€/);
    expect(flat(sheet.textContent)).toMatch(/Sam30715€/);
    const from = within(sheet).getByRole("table", { name: "D'où vient l'argent" });
    expect(flat(within(from).getByText("PEA").closest("tr")!.textContent)).toMatch(/21769€816€/);
    expect(within(sheet).getByText("PER Linxea").closest("li")).toHaveTextContent(/retraite/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Modifier" }));
    expect(onEdit).toHaveBeenCalledWith(plans[1]);
  });

  it("il manque : la somme et le versement de plus qui la comble", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: /^Mariage/ }));
    const sheet = screen.getByRole("dialog", { name: "Mariage" });
    expect(flat(sheet.textContent)).toMatch(/Ilmanque4862€/);
    expect(flat(sheet.textContent)).toMatch(/\+230€\/mois/);
  });

  it("sans projet : de quoi en ajouter ; « Ajouter » ouvre la saisie", () => {
    const onAdd = vi.fn();
    renderCard({ plans: [], onAdd });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(onAdd).toHaveBeenCalled();
  });
});

describe("saisie d'un projet", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: { project?: unknown }) =>
      cmd === "add_project" || cmd === "update_project" ? { id: "new", ...(args.project as object) } : true,
    );
  });
  const renderSheet = (over: Partial<Parameters<typeof ProjectSheet>[0]> = {}) => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <ProjectSheet people={PEOPLE} deviceOwner="camille" today="2026-11-27" onClose={onClose} onSaved={onSaved} {...over} />
      </ToastProvider>,
    );
    return { onSaved, onClose };
  };

  it("une phrase remplit les champs ; commun : rangé chez la personne de l'appareil", async () => {
    const { onSaved } = renderSheet();
    fireEvent.change(screen.getByLabelText("En une phrase"), { target: { value: "Mariage 30 000 sept 2028 commun" } });
    expect(screen.getByLabelText("Nom")).toHaveValue("Mariage");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith("add_project", {
      profileId: "camille",
      project: { label: "Mariage", amount: 30_000, month: "2028-09", shared: true, keeps_value: false },
    });
  });

  it("un projet de Sam se range chez Sam ; « reste dans le patrimoine » se coche", async () => {
    const { onSaved } = renderSheet();
    fireEvent.change(screen.getByLabelText("En une phrase"), { target: { value: "Voiture 15k 09/2027" } });
    fireEvent.click(screen.getByRole("tab", { name: "Sam" }));
    fireEvent.click(screen.getByRole("switch", { name: "Reste dans le patrimoine" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith("add_project", {
      profileId: "sam",
      project: { label: "Voiture", amount: 15_000, month: "2027-09", shared: false, keeps_value: true },
    });
  });
});

describe("réserve de précaution", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (_cmd: string, args: { amount: number }) => args.amount);
  });

  it("une ligne par personne ; seule celle qui change part au serveur, chez son profil", async () => {
    const onSaved = vi.fn();
    render(
      <ToastProvider>
        <ReserveSheet people={PEOPLE} reserves={{ camille: 5_000, sam: 5_000 }} onClose={vi.fn()} onSaved={onSaved} />
      </ToastProvider>,
    );
    fireEvent.change(screen.getByLabelText("Sam"), { target: { value: "3 000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("set_project_reserve", { profileId: "sam", amount: 3_000 });
  });
});
