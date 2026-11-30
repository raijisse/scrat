import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FoyerGoalHead, ProfileGoalHead } from "../GoalHead";
import { goalModel } from "../../../utils/objectives";
import type { NetWorth, Profile, UltimateTarget } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const now = new Date(2026, 10, 30);
const netWorth = { total: 100000, total_savings: 100000, total_equity: 0, properties: [] } as unknown as NetWorth;
const projection = (monthly: number) => ({
  per_account: [{ account_id: "a", current_balance: 0, target: 0, monthly_avg_contribution: monthly, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }],
  total_current: 0, total_target: 0, estimated_target_date: null,
});
const modelOf = (target: UltimateTarget, monthly = 2000, nw = netWorth) =>
  goalModel({ target, netWorth: nw, projection: projection(monthly), properties: [], propertyUpdates: [], rate: null, now });
const norm = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]/g, "");

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(true);
});

function profile(target: UltimateTarget | null, opts: { monthly?: number; onTargetSet?: () => void; readOnly?: boolean } = {}) {
  return render(
    <ProfileGoalHead
      target={target}
      model={target ? modelOf(target, opts.monthly) : null}
      currency="EUR"
      readOnly={opts.readOnly ?? false}
      onTargetSet={opts.onTargetSet ?? vi.fn()}
      now={now}
    />,
  );
}

describe("objectif long terme d'un profil", () => {
  it("« 100 000 / 130 000 € », coloré, puis une phrase sans le taux ; plus de jalons", () => {
    const { container } = profile({ amount: 130000, target_date: null });
    expect(norm(container.textContent)).toMatch(/100000\/130000€/);
    expect(container.querySelector(".lt-current.lt-pace--ok")).not.toBeNull();
    // 30 000 à 2 000 €/mois : 15 mois.
    expect(screen.getByText("Atteint vers févr. 2028.")).toBeInTheDocument();
    expect(screen.queryByText(/objectif atteint/)).toBeNull();
  });

  it("l'échéance, avec l'année, et l'effort qui la tient — sans « tu verses » (dit dans les hypothèses)", () => {
    const { container, unmount } = profile({ amount: 130000, target_date: "2036-12-31" });
    expect(screen.getByText("Échéance : 31 décembre 2036")).toBeInTheDocument();
    expect(norm(container.textContent)).toMatch(/\d+€\/moissuffisent/);
    expect(norm(container.textContent)).not.toMatch(/tuverses/);
    unmount();
    const late = profile({ amount: 1_000_000, target_date: "2028-12-31" });
    expect(norm(late.container.textContent)).toMatch(/Ilmanque\d+€\/mois/);
    expect(late.container.querySelector(".lt-current.lt-pace--far")).not.toBeNull();
  });

  it("déjà atteint : le dit", () => {
    profile({ amount: 50000, target_date: null });
    expect(screen.getByText("Objectif atteint.")).toBeInTheDocument();
  });

  it("un seul « Modifier » ; la suppression est dans le formulaire et se confirme", async () => {
    const onTargetSet = vi.fn();
    profile({ amount: 500000, target_date: null }, { onTargetSet });
    expect(screen.queryByLabelText(/Supprimer l'objectif long terme/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    fireEvent.click(screen.getByRole("button", { name: "Supprimer l'objectif" }));
    expect(invokeMock).not.toHaveBeenCalled();
    const group = screen.getByRole("group", { name: /Confirmer la suppression/ });
    expect(norm(group.textContent)).toMatch(/Supprimerl'objectifde500000€\?/);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("clear_ultimate_target"));
    await waitFor(() => expect(onTargetSet).toHaveBeenCalled());
  });

  it("« Annuler » dans la confirmation garde l'objectif", () => {
    profile({ amount: 500000, target_date: null });
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    fireEvent.click(screen.getByRole("button", { name: "Supprimer l'objectif" }));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Supprimer" })).toBeNull();
  });

  it("modifier enregistre le montant et la date", async () => {
    const onTargetSet = vi.fn();
    profile({ amount: 500000, target_date: null }, { onTargetSet });
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    fireEvent.change(screen.getByLabelText("Montant cible"), { target: { value: "600 000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_ultimate_target", { amount: 600000, targetDate: null }));
    await waitFor(() => expect(onTargetSet).toHaveBeenCalled());
  });

  it("sans objectif : « Définir », accentué (ux-d18)", () => {
    profile(null);
    expect(screen.getByRole("button", { name: /Définir un objectif long terme/ })).toBeInTheDocument();
  });
});

describe("objectifs long terme du foyer", () => {
  const camille = { id: "camille", name: "Camille", color: "" } as Profile;
  const sam = { id: "sam", name: "Sam", color: "" } as Profile;
  const line = (member: Profile, amount: number | null, monthly = 2000) => {
    const target = amount ? { amount, target_date: null } : null;
    return { member, loaded: true, target, model: target ? modelOf(target, monthly) : null };
  };

  it("l'ensemble en tête, puis une ligne par personne avec son ✎", () => {
    const onChoose = vi.fn();
    const { container } = render(
      <FoyerGoalHead lines={[line(camille, 130000), line(sam, 160000)]} joint={9} currency="EUR" chooseLabel="Ouvrir le profil" onChoose={onChoose} now={now} />,
    );
    const text = norm(container.textContent);
    expect(text.indexOf("200000/290000€")).toBeLessThan(text.indexOf("Camille"));
    expect(screen.getByText("Ensemble atteint vers août 2027.")).toBeInTheDocument();
    expect(screen.getByLabelText("Objectif de Camille")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Modifier celui de Sam" }));
    expect(onChoose).toHaveBeenCalledWith("sam");
  });

  it("une personne sans objectif : un lien vers son profil, et pas d'ensemble à une seule", () => {
    render(
      <FoyerGoalHead lines={[line(camille, 130000), line(sam, null)]} joint={null} currency="EUR" chooseLabel="Ouvrir le profil" onChoose={vi.fn()} now={now} />,
    );
    expect(screen.getByRole("button", { name: "Ouvrir le profil pour en définir un" })).toBeInTheDocument();
    expect(screen.queryByText(/^Ensemble/)).toBeNull();
  });
});
