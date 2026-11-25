import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Account, DueOccurrence, Position, RecurringPlan } from "../../../types";
import { ApiError } from "../../../api-error";
import { ToastProvider } from "../../ui";

// Chaque appel compte : un geste doit envoyer exactement une requête.
const invoke = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("../../../AppDataContext", () => ({
  useAppData: () => ({ profiles: [{ id: "camille", name: "Camille", color: "#8b5cf6" }, { id: "sam", name: "Sam", color: "#06b6d4" }] }),
}));

import { DueCard } from "../DueCard";
import { confirmedAll } from "../dueRows";
import type { InterestDue } from "../../../utils/interestDues";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});

const account = (id: string, label: string, envelope_type: Account["envelope_type"]): Account => ({
  id, label, initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type,
});
const fees = { fixed: 1.9, pct: 0, min: 0 };
const plan = (id: string, account_id: string, kind: "buy" | "deposit", amount: number): RecurringPlan => ({
  id, account_id, kind, amount, day_of_month: 5, start_date: "2026-11-05", paused: false,
  ...(kind === "buy" ? { position_id: "cw8", fees } : { fees: { fixed: 0, pct: 0, min: 0 } }), label: "", modified_at: "2026-11-01T00:00:00Z",
});
const dca: DueOccurrence = {
  plan_id: "p1", account_id: "pea", kind: "buy", date: "2026-11-05", amount: 750,
  proposal: { position_id: "cw8", price: 711.81, price_date: "2026-11-05", shares: 1, fees: 1.9, cost: 713.71, remainder: 36.29 },
};
const av: DueOccurrence = {
  plan_id: "p2", account_id: "av", kind: "deposit", date: "2026-11-10", amount: 150,
  proposal: { price: null, price_date: null, shares: null, fees: 0, cost: 0, remainder: 150 },
};
const line: Position = { id: "cw8", account_id: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 25, avg_cost: 500, shares_history: [] };

function setup(
  due: DueOccurrence[],
  o: { isFoyer?: boolean; plans?: RecurringPlan[]; accounts?: Account[]; positions?: Position[]; interest?: InterestDue[] } = {},
) {
  const onDone = vi.fn().mockResolvedValue(undefined);
  render(
    <DueCard
      due={due}
      interest={o.interest}
      accounts={o.accounts ?? [account("pea", "PEA Bourse Direct", "pea"), account("av", "Assurance-vie Linxea", "assurance_vie")]}
      positions={o.positions ?? [line]}
      plans={o.plans ?? [plan("p1", "pea", "buy", 750), plan("p2", "av", "deposit", 150)]}
      currency="EUR"
      isFoyer={!!o.isFoyer}
      onDone={onDone}
    />,
  );
  return { onDone };
}

const row = (label: string) => screen.getByText(label).closest("li")!;

describe("À confirmer : un geste, une requête", () => {
  it("rien à confirmer : pas de carte", () => {
    const { container } = render(
      <DueCard due={[]} accounts={[]} positions={[]} plans={[]} currency="EUR" isFoyer={false} onDone={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("une ligne par échéance : compte, date avec l'année, parts × cours et frais, montant", () => {
    setup([dca, av]);
    expect(screen.getByRole("heading", { name: /À confirmer/ })).toHaveTextContent("2");
    const r = row("PEA Bourse Direct");
    expect(r).toHaveTextContent("5 nov. 2026");
    expect(r).toHaveTextContent(/1 part CW8\.PA à 711,81\s?€/);
    expect(r).toHaveTextContent(/frais 1,90/);
    expect(r).toHaveTextContent(/750,00/);
    expect(row("Assurance-vie Linxea")).toHaveTextContent(/Versement/);
  });

  // Revue lot 5 : le serveur recalculerait sur son cache du moment ; on envoie ce qui est affiché.
  it("Confirmer : une requête avec le cours, les parts et les frais affichés, puis la relecture", async () => {
    const { onDone } = setup([dca, av]);
    fireEvent.click(within(row("PEA Bourse Direct")).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "p1", date: "2026-11-05", overrides: { price: 711.81, shares: 1, fees: 1.9 } });
    fireEvent.click(within(row("Assurance-vie Linxea")).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenLastCalledWith("confirm_plan_occurrence", { planId: "p2", date: "2026-11-10" });
  });

  it("« Pas cette fois » : une requête", async () => {
    const { onDone } = setup([dca, av]);
    fireEvent.click(within(row("Assurance-vie Linxea")).getByRole("button", { name: "Pas cette fois" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("skip_plan_occurrence", { planId: "p2", date: "2026-11-10" });
  });

  it("« Tout confirmer » dès deux échéances : une seule requête pour toutes", async () => {
    const { onDone } = setup([dca, av]);
    fireEvent.click(screen.getByRole("button", { name: "Tout confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrences", {
      items: [{ plan_id: "p1", date: "2026-11-05", overrides: { price: 711.81, shares: 1, fees: 1.9 } }, { plan_id: "p2", date: "2026-11-10" }],
    });
  });

  it("une seule échéance : pas de « Tout confirmer »", () => {
    setup([av]);
    expect(screen.queryByRole("button", { name: "Tout confirmer" })).toBeNull();
  });

  it("corriger le cours recalcule les parts, et part avec la confirmation", async () => {
    setup([dca, av]);
    const r = row("PEA Bourse Direct");
    fireEvent.click(within(r).getByRole("button", { name: /Corriger/ }));
    fireEvent.change(within(r).getByLabelText("Cours"), { target: { value: "370" } });
    expect(r).toHaveTextContent(/2 parts CW8\.PA à 370,00\s?€/);
    expect(within(r).getByLabelText("Parts")).toHaveValue("2");
    fireEvent.click(within(r).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "p1", date: "2026-11-05", overrides: { price: 370, shares: 2, fees: 1.9 } });
  });

  it("une correction invalide bloque Confirmer et Tout confirmer, sans requête", () => {
    setup([dca, av]);
    const r = row("PEA Bourse Direct");
    fireEvent.click(within(r).getByRole("button", { name: /Corriger/ }));
    fireEvent.change(within(r).getByLabelText("Parts"), { target: { value: "1,5" } });
    expect(r).toHaveTextContent("Parts entières sur ce compte");
    expect(within(r).getByRole("button", { name: "Confirmer" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Tout confirmer" })).toBeDisabled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("cours inconnu : à saisir avant de confirmer", async () => {
    const blind: DueOccurrence = { ...dca, proposal: { ...dca.proposal, price: null, price_date: null, shares: null, fees: 0, cost: 0, remainder: 750 } };
    setup([blind]);
    const r = row("PEA Bourse Direct");
    expect(r).toHaveTextContent("cours à saisir");
    expect(within(r).getByRole("button", { name: "Confirmer" })).toBeDisabled();
    fireEvent.change(within(r).getByLabelText("Cours"), { target: { value: "700" } });
    fireEvent.click(within(r).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "p1", date: "2026-11-05", overrides: { price: 700, shares: 1, fees: 1.9 } });
  });

  it("un refus du serveur : une phrase, rien de relu", async () => {
    invoke.mockRejectedValueOnce(new ApiError(409, "Échéance de 11/2026 déjà enregistrée"));
    const { onDone } = setup([dca, av]);
    fireEvent.click(within(row("PEA Bourse Direct")).getByRole("button", { name: "Confirmer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Échéance de 11/2026 déjà enregistrée");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("vue foyer : chaque échéance part vers son titulaire, en une requête", async () => {
    const px = (d: DueOccurrence, p: string): DueOccurrence => ({
      ...d, plan_id: `${p}:${d.plan_id}`, account_id: `${p}:${d.account_id}`,
      proposal: { ...d.proposal, ...(d.proposal.position_id ? { position_id: `${p}:${d.proposal.position_id}` } : {}) },
    });
    const due = [px(dca, "camille"), px(av, "sam")];
    const { onDone } = setup(due, {
      isFoyer: true,
      accounts: [account("camille:pea", "PEA Bourse Direct", "pea"), account("sam:av", "Assurance-vie Linxea", "assurance_vie")],
      positions: [{ ...line, id: "camille:cw8", account_id: "camille:pea" }],
      plans: [
        { ...plan("camille:p1", "camille:pea", "buy", 750), position_id: "camille:cw8" },
        plan("sam:p2", "sam:av", "deposit", 150),
      ],
    });
    fireEvent.click(within(row("Assurance-vie Linxea")).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenLastCalledWith("confirm_plan_occurrence", { profileId: "sam", planId: "p2", date: "2026-11-10" });
    fireEvent.click(screen.getByRole("button", { name: "Tout confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith("confirm_plan_occurrences", {
      profileId: "camille",
      items: [
        { profile_id: "camille", plan_id: "p1", date: "2026-11-05", overrides: { price: 711.81, shares: 1, fees: 1.9 } },
        { profile_id: "sam", plan_id: "p2", date: "2026-11-10" },
      ],
    });
  });
});

describe("S2 — intérêts du 31/12 à confirmer", () => {
  const lep: InterestDue = { key: "interets:lep:2026", accountId: "lep", year: 2026, date: "2026-12-31", amount: 259.12 };
  const accounts = [account("pea", "PEA Bourse Direct", "pea"), account("lep", "LEP", "lep")];

  it("« LEP · 31 déc. 2026 · Intérêts 2026 · ≈ 259,12 € » ; Confirmer écrit une opération Intérêts au 31/12", async () => {
    invoke.mockResolvedValue([{ id: "op-int" }]);
    const { onDone } = setup([], { interest: [lep], accounts });
    const r = row("LEP");
    expect(r).toHaveTextContent(/31 déc\. 2026 · Intérêts 2026/);
    expect(r).toHaveTextContent(/≈ 259,12/);
    fireEvent.click(within(r).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith("apply_operation", {
      ops: [{ kind: "interest", account_id: "lep", date: "2026-12-31", amount: 259.12 }],
    });
  });

  it("le chiffre de la banque se corrige sur la ligne : il remplace l'estimation, sans « ≈ »", async () => {
    invoke.mockResolvedValue([{ id: "op-int" }]);
    const { onDone } = setup([], { interest: [lep], accounts });
    fireEvent.click(within(row("LEP")).getByRole("button", { name: "Corriger le montant" }));
    fireEvent.change(within(row("LEP")).getByLabelText("Montant"), { target: { value: "261,40" } });
    expect(row("LEP")).not.toHaveTextContent("≈");
    fireEvent.click(within(row("LEP")).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith("apply_operation", { ops: [expect.objectContaining({ kind: "interest", amount: 261.4 })] });
  });

  it("« Tout confirmer » : les échéances et les intérêts du foyer, chacun chez son titulaire, en une requête", async () => {
    invoke.mockResolvedValue([]);
    const px = (d: DueOccurrence, p: string): DueOccurrence => ({
      ...d, plan_id: `${p}:${d.plan_id}`, account_id: `${p}:${d.account_id}`,
      proposal: { ...d.proposal, ...(d.proposal.position_id ? { position_id: `${p}:${d.proposal.position_id}` } : {}) },
    });
    const { onDone } = setup([px(av, "camille")], {
      isFoyer: true,
      accounts: [account("camille:av", "Assurance-vie Linxea", "assurance_vie"), account("sam:lep", "LEP", "lep")],
      plans: [plan("camille:p2", "camille:av", "deposit", 150)],
      interest: [{ ...lep, key: "interets:sam:lep:2026", accountId: "sam:lep" }],
    });
    expect(screen.getByRole("heading", { name: /À confirmer/ })).toHaveTextContent("2");
    fireEvent.click(screen.getByRole("button", { name: "Tout confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrences", {
      profileId: "camille",
      items: [{ profile_id: "camille", plan_id: "p2", date: "2026-11-10" }],
      interest: [{ profile_id: "sam", account_id: "lep", year: 2026, amount: 259.12 }],
    });
  });

  it("le toast de « Tout confirmer » dit ce qui a été confirmé, intérêts compris", () => {
    expect(confirmedAll(2, [])).toBe("2 échéances confirmées");
    expect(confirmedAll(2, [2026])).toBe("2 échéances et intérêts 2026 confirmés");
    expect(confirmedAll(1, [2026, 2026])).toBe("1 échéance et intérêts 2026 confirmés");
    expect(confirmedAll(0, [2026, 2026, 2026, 2026])).toBe("Intérêts 2026 confirmés (4 livrets)");
  });
});

describe("C2 — à deux : les échéances de la personne de l'appareil d'abord", () => {
  afterEach(() => localStorage.removeItem("scrat:deviceOwner"));

  it("sur le téléphone de Sam, sa ligne passe avant les achats de Camille", () => {
    localStorage.setItem("scrat:deviceOwner", "sam");
    const px = (d: DueOccurrence, p: string): DueOccurrence => ({
      ...d, plan_id: `${p}:${d.plan_id}`, account_id: `${p}:${d.account_id}`,
      proposal: { ...d.proposal, ...(d.proposal.position_id ? { position_id: `${p}:${d.proposal.position_id}` } : {}) },
    });
    setup([px(dca, "camille"), px(av, "sam")], {
      isFoyer: true,
      accounts: [account("camille:pea", "PEA Bourse Direct", "pea"), account("sam:av", "Assurance-vie Linxea", "assurance_vie")],
      positions: [{ ...line, id: "camille:cw8", account_id: "camille:pea" }],
      plans: [{ ...plan("camille:p1", "camille:pea", "buy", 750), position_id: "camille:cw8" }, plan("sam:p2", "sam:av", "deposit", 150)],
    });
    const titles = screen.getAllByRole("listitem").map((li) => li.querySelector(".due-title")?.textContent);
    expect(titles).toEqual(["SAssurance-vie Linxea", "CPEA Bourse Direct"]);
  });
});

describe("À confirmer : échéances déjà comptées, cours daté, « Annuler »", () => {
  const sept: DueOccurrence = { ...dca, date: "2026-09-05", proposal: { ...dca.proposal, price_date: "2026-09-04" }, covered_by: { kind: "statement", date: "2026-11-03" } };
  const oct: DueOccurrence = { ...dca, date: "2026-10-05", proposal: { ...dca.proposal, price_date: "2026-10-05" } };

  // Revue lot 5 : une échéance avant le dernier relevé était proposée puis refusée, et bloquait « Tout confirmer ».
  it("déjà dans un relevé : dite, passée seulement, hors pastille et hors « Tout confirmer »", async () => {
    const { onDone } = setup([sept, oct, dca]);
    expect(screen.getByRole("heading", { name: /À confirmer/ })).toHaveTextContent("2");
    const r = screen.getAllByRole("listitem")[0];
    expect(r).toHaveTextContent("5 sept. 2026 · dans le relevé du 3 nov. 2026");
    expect(within(r).queryByRole("button", { name: "Confirmer" })).toBeNull();
    expect(within(r).queryByRole("button", { name: /Corriger/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tout confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [, sent] = invoke.mock.calls[0];
    expect(sent.items.map((i: { date: string }) => i.date)).toEqual(["2026-10-05", "2026-11-05"]);
    fireEvent.click(within(r).getByRole("button", { name: "Pas cette fois" }));
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith("skip_plan_occurrence", { planId: "p1", date: "2026-09-05" }));
  });

  it("dans les parts : la date du début de leur historique, ou la ligne", () => {
    setup([
      { ...sept, covered_by: { kind: "shares_history", date: "2026-10-01" } },
      { ...oct, covered_by: { kind: "shares_history" } },
    ]);
    const [a, b] = screen.getAllByRole("listitem");
    expect(a).toHaveTextContent("dans les parts du 1er oct. 2026");
    expect(b).toHaveTextContent("dans les parts de la ligne");
    expect(screen.queryByRole("button", { name: "Tout confirmer" })).toBeNull();
  });

  it("un relevé le jour même est signalé ; le cours d'un autre jour est daté", () => {
    setup([{ ...dca, statement_same_day: true, proposal: { ...dca.proposal, price_date: "2026-11-04" } }]);
    const r = row("PEA Bourse Direct");
    expect(r).toHaveTextContent("cours du 4 nov. 2026");
    expect(r).toHaveTextContent("relevé le même jour");
    expect(within(r).getByRole("button", { name: "Confirmer" })).toBeEnabled();
  });

  it("le cours du jour de l'échéance n'est pas daté une seconde fois", () => {
    setup([dca]);
    expect(row("PEA Bourse Direct")).not.toHaveTextContent("cours du");
  });

  it("« Pas cette fois » puis « Annuler » : l'échéance revient, une requête chacun", async () => {
    invoke.mockResolvedValue(true);
    const onDone = vi.fn().mockResolvedValue(undefined);
    render(
      <ToastProvider>
        <DueCard due={[av]} accounts={[account("av", "Assurance-vie Linxea", "assurance_vie")]} positions={[]} plans={[plan("p2", "av", "deposit", 150)]} currency="EUR" isFoyer={false} onDone={onDone} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pas cette fois" }));
    const toast = screen.getByRole("status");
    await waitFor(() => expect(toast).toHaveTextContent("Échéance du 10 nov. 2026 passée"));
    invoke.mockClear();
    fireEvent.click(within(toast).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(toast).toHaveTextContent("Annulé"));
    expect(invoke.mock.calls).toEqual([["unskip_plan_occurrence", { planId: "p2", date: "2026-11-10" }]]);
  });

  it("Confirmer puis « Annuler » : l'opération est supprimée", async () => {
    invoke.mockResolvedValue({ occurrence: {}, operation: { id: "op-1" } });
    render(
      <ToastProvider>
        <DueCard due={[dca]} accounts={[account("pea", "PEA Bourse Direct", "pea")]} positions={[line]} plans={[plan("p1", "pea", "buy", 750)]} currency="EUR" isFoyer={false} onDone={vi.fn()} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmer" }));
    const toast = screen.getByRole("status");
    await waitFor(() => expect(toast).toHaveTextContent("Échéance du 5 nov. 2026 confirmée"));
    invoke.mockClear();
    fireEvent.click(within(toast).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(invoke.mock.calls).toEqual([["delete_operation", { operationId: "op-1" }]]));
  });
});
