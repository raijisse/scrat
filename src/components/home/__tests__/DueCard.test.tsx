import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Account, DueOccurrence, Position, RecurringPlan } from "../../../types";
import { ApiError } from "../../../api-error";

// Chaque appel compte : un geste doit envoyer exactement une requête.
const invoke = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("../../../AppDataContext", () => ({
  useAppData: () => ({ profiles: [{ id: "camille", name: "Camille", color: "#8b5cf6" }, { id: "sam", name: "Sam", color: "#06b6d4" }] }),
}));

import { DueCard } from "../DueCard";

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

function setup(due: DueOccurrence[], o: { isFoyer?: boolean; plans?: RecurringPlan[]; accounts?: Account[]; positions?: Position[] } = {}) {
  const onDone = vi.fn().mockResolvedValue(undefined);
  render(
    <DueCard
      due={due}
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
    expect(r).toHaveTextContent(/1 CW8\.PA × 711,81/);
    expect(r).toHaveTextContent(/frais 1,90/);
    expect(r).toHaveTextContent(/750,00/);
    expect(row("Assurance-vie Linxea")).toHaveTextContent(/Versement/);
  });

  it("Confirmer : une requête, puis la relecture", async () => {
    const { onDone } = setup([dca, av]);
    fireEvent.click(within(row("PEA Bourse Direct")).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "p1", date: "2026-11-05" });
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
      items: [{ plan_id: "p1", date: "2026-11-05" }, { plan_id: "p2", date: "2026-11-10" }],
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
    expect(r).toHaveTextContent(/2 CW8\.PA × 370,00/);
    expect(within(r).getByLabelText("Parts")).toHaveValue("2");
    fireEvent.click(within(r).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "p1", date: "2026-11-05", overrides: { price: 370 } });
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
    expect(invoke).toHaveBeenCalledWith("confirm_plan_occurrence", { planId: "p1", date: "2026-11-05", overrides: { price: 700 } });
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
        { profile_id: "camille", plan_id: "p1", date: "2026-11-05" },
        { profile_id: "sam", plan_id: "p2", date: "2026-11-10" },
      ],
    });
  });
});
