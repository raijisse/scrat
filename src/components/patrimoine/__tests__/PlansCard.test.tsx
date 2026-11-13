import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Account, PortfolioLine, RecurringPlan } from "../../../types";

const invoke = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { PlansCard } from "../PlansCard";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-12T12:00:00"));
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});

const account = (label: string, envelope_type: Account["envelope_type"], id = "pea"): Account => ({
  id, label, initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type,
});
const line: PortfolioLine = {
  position: { id: "cw8", account_id: "pea", ticker: "CW8.PA", label: "Amundi MSCI World", shares: 25, avg_cost: 500, shares_history: [] },
  current_price: 711.81, change_pct: null, market_value: 17795, unrealized_gain: 0, unrealized_gain_pct: null,
};
const dca: RecurringPlan = {
  id: "p1", account_id: "pea", kind: "buy", amount: 750, day_of_month: 5, start_date: "2026-11-05", paused: false,
  position_id: "cw8", fees: { fixed: 1.9, pct: 0, min: 0 }, label: "", modified_at: "2026-11-01T00:00:00Z",
};

function setup(o: { account?: Account; plans?: RecurringPlan[]; lines?: PortfolioLine[]; canWrite?: boolean; profileId?: string } = {}) {
  const onSaved = vi.fn().mockResolvedValue(undefined);
  const r = render(
    <PlansCard
      account={o.account ?? account("PEA Bourse Direct", "pea")}
      plans={o.plans ?? [dca]}
      lines={o.lines ?? [line]}
      currency="EUR"
      canWrite={o.canWrite ?? true}
      profileId={o.profileId}
      onSaved={onSaved}
    />,
  );
  return { onSaved, ...r };
}

describe("Programmés : la liste", () => {
  it("une ligne par plan : ligne achetée, jour, frais, montant", () => {
    setup({ plans: [dca, { ...dca, id: "p2", kind: "deposit", position_id: undefined, day_of_month: 0, amount: 150, paused: true, fees: { fixed: 0, pct: 0, min: 0 } }] });
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/CW8\.PA/);
    expect(rows[0]).toHaveTextContent(/Le 5 du mois · frais 1,90/);
    expect(rows[0]).toHaveTextContent(/750,00/);
    expect(rows[1]).toHaveTextContent(/Versement/);
    expect(rows[1]).toHaveTextContent(/Fin de mois/);
    expect(rows[1]).toHaveTextContent(/En pause/);
  });

  it("lecture seule : la liste sans action ; sans plan, pas de carte", () => {
    setup({ canWrite: false });
    expect(screen.queryByRole("button", { name: "Ajouter" })).toBeNull();
    expect(screen.getByRole("button", { name: /CW8\.PA/ })).toBeDisabled();
    const { container } = render(
      <PlansCard account={account("PEA", "pea")} plans={[]} lines={[]} currency="EUR" canWrite onSaved={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Programmés : un geste, une requête", () => {
  it("ajouter un achat, courtier inconnu : frais en saisie libre", async () => {
    const { onSaved } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Frais")).toHaveValue("");
    fireEvent.change(within(dialog).getByLabelText("Montant par mois"), { target: { value: "750" } });
    fireEvent.change(within(dialog).getByLabelText("Jour"), { target: { value: "5" } });
    fireEvent.change(within(dialog).getByLabelText("Fixe par ordre"), { target: { value: "1,90" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("add_plan", {
      plan: {
        account_id: "pea", kind: "buy", amount: 750, day_of_month: 5, start_date: "2026-11-12", end_date: null, paused: false,
        position_id: "cw8", fees: { fixed: 1.9, pct: 0, min: 0 }, label: "",
      },
    });
  });

  it("courtier connu : ses préréglages, avec les frais estimés", () => {
    setup({ account: account("PEA BoursoBank", "pea") });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    const dialog = screen.getByRole("dialog");
    const select = within(dialog).getByLabelText("Frais") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      "BoursoBank Découverte", "BoursoBank Trader", "BoursoBank Ultimate Trader", "BoursoBank ETF Boursomarkets",
      "BoursoBank Plan d'épargne", "Saisie libre",
    ]);
    fireEvent.change(within(dialog).getByLabelText("Montant par mois"), { target: { value: "450" } });
    expect(dialog).toHaveTextContent(/1,99\s?€ par ordre/);
    expect(within(dialog).queryByLabelText("Fixe par ordre")).toBeNull();
  });

  it("un livret : versement seul, sans frais", async () => {
    const livret = { ...dca, id: "p9", account_id: "livret-a", kind: "deposit" as const, position_id: undefined, fees: { fixed: 0, pct: 0, min: 0 } };
    const { onSaved } = setup({ account: account("Livret A", "livret_a", "livret-a"), plans: [livret], lines: [] });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("tablist")).toBeNull();
    expect(within(dialog).queryByLabelText("Frais")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Montant par mois"), { target: { value: "100" } });
    fireEvent.change(within(dialog).getByLabelText("Jour"), { target: { value: "0" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][1].plan).toMatchObject({ account_id: "livret-a", kind: "deposit", day_of_month: 0, position_id: null, fees: { fixed: 0, pct: 0, min: 0 } });
  });

  it("modifier : le plan d'origine garde son début", async () => {
    const { onSaved } = setup({ profileId: "camille" });
    fireEvent.click(screen.getByRole("button", { name: /CW8\.PA/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Montant par mois"), { target: { value: "800" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("update_plan", expect.objectContaining({
      profileId: "camille", planId: "p1", plan: expect.objectContaining({ amount: 800, start_date: "2026-11-05", fees: { fixed: 1.9, pct: 0, min: 0 } }),
    }));
  });

  it("mettre en pause : une requête, le plan tel qu'enregistré", async () => {
    const { onSaved } = setup();
    fireEvent.click(screen.getByRole("button", { name: /CW8\.PA/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Mettre en pause" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("update_plan", { planId: "p1", plan: expect.objectContaining({ paused: true, amount: 750 }) });
  });

  it("supprimer : confirmé, une requête", async () => {
    const { onSaved } = setup();
    fireEvent.click(screen.getByRole("button", { name: /CW8\.PA/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Supprimer" }));
    const confirm = screen.getByRole("dialog");
    expect(confirm).toHaveTextContent("Supprimer le programme ?");
    fireEvent.click(within(confirm).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("delete_plan", { planId: "p1" });
  });
});
