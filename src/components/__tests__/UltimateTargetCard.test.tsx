import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { UltimateTargetCard } from "../UltimateTargetCard";
import type { NetWorth, UltimateTarget } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const ultimateTarget: UltimateTarget = { amount: 500000, target_date: null };
const netWorth = { total: 100000, total_savings: 100000, total_equity: 0, properties: [] } as unknown as NetWorth;

beforeEach(() => { invokeMock.mockReset(); invokeMock.mockResolvedValue(true); });

function renderCard(onTargetSet = vi.fn()) {
  return render(
    <UltimateTargetCard
      ultimateTarget={ultimateTarget}
      netWorth={netWorth}
      projection={null}
      properties={[]}
      propertyUpdates={[]}
      onTargetSet={onTargetSet}
      currency="EUR"
      rate={null}
    />
  );
}

describe("UltimateTargetCard", () => {
  it("the ✕ asks for an inline confirmation before clear_ultimate_target + onTargetSet", async () => {
    const onTargetSet = vi.fn();
    renderCard(onTargetSet);
    fireEvent.click(screen.getByLabelText(/Supprimer l'objectif long terme/i));
    // Rien n'est supprimé au premier geste.
    expect(invokeMock).not.toHaveBeenCalled();
    const group = screen.getByRole("group", { name: /Confirmer la suppression/ });
    expect(group.textContent?.replace(/\s/g, "")).toMatch(/Supprimerl'objectifde500000€\?/);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("clear_ultimate_target"));
    await waitFor(() => expect(onTargetSet).toHaveBeenCalled());
  });

  it("« Annuler » keeps the long-term objective", () => {
    renderCard();
    fireEvent.click(screen.getByLabelText(/Supprimer l'objectif long terme/i));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Supprimer" })).toBeNull();
  });
});

describe("UltimateTargetCard — une phrase, des jalons honnêtes (calc09)", () => {
  const projection = {
    per_account: [{ account_id: "a", current_balance: 0, target: 0, monthly_avg_contribution: 2000, monthly_avg_gain: 0, estimated_target_date: null, on_track: true }],
    total_current: 0, total_target: 0, estimated_target_date: null,
  };
  const card = (target: UltimateTarget) => render(
    <UltimateTargetCard
      ultimateTarget={target}
      netWorth={netWorth}
      projection={projection}
      properties={[]}
      propertyUpdates={[]}
      onTargetSet={vi.fn()}
      currency="EUR"
      rate={null}
      title="Objectif long terme"
    />,
  );

  it("dit quand l'objectif sera atteint et marque le dernier jalon « objectif atteint »", () => {
    card({ amount: 130000, target_date: null });
    expect(screen.getByText(/^Atteint vers .+ au rythme actuel\.$/)).toBeInTheDocument();
    expect(screen.getByText(/objectif atteint/)).toBeInTheDocument();
  });

  it("avec des projets : la date en tient compte, et la date sans eux est rappelée", () => {
    const now = new Date();
    const label = (months: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() + months, 1);
      return `${["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."][d.getMonth()]} ${d.getFullYear()}`;
    };
    // 100 000 € + 2 000 €/mois vers 130 000 € : 15 mois ; 24 000 € de projets en plus : 27 mois.
    render(
      <UltimateTargetCard
        ultimateTarget={{ amount: 130000, target_date: null }}
        netWorth={netWorth}
        projection={projection}
        properties={[]}
        propertyUpdates={[]}
        onTargetSet={vi.fn()}
        currency="EUR"
        rate={null}
        projectsAdjust={[-24000]}
      />,
    );
    expect(screen.getByText(`Atteint vers ${label(27)} au rythme actuel.`)).toBeInTheDocument();
    expect(screen.getByText(`${label(15)} sans les projets`)).toBeInTheDocument();
  });

  it("objectif déjà atteint : le dit", () => {
    card({ amount: 50000, target_date: null });
    expect(screen.getByText("Objectif atteint.")).toBeInTheDocument();
  });

  it("sous la phrase, l'effort qui tient l'échéance (lot D, P1)", () => {
    const year = new Date().getFullYear();
    // 2 000 €/mois tiennent largement 130 000 € dans dix ans ; pas assez pour 1 M€ dans deux ans.
    const { unmount } = card({ amount: 130000, target_date: `${year + 10}-12-31` });
    const line = (re: RegExp) => screen.getByText((_, el) => el?.classList.contains("goal-effort") === true && re.test((el.textContent ?? "").replace(/[\s  ]/g, "")));
    expect(line(/^\d+€\/moissuffisent·tuverses2000€$/)).toBeInTheDocument();
    unmount();
    card({ amount: 1_000_000, target_date: `${year + 2}-12-31` });
    expect(line(/^Ilmanque\d+€\/mois$/)).toBeInTheDocument();
  });

  it("sans échéance, pas d'effort", () => {
    card({ amount: 130000, target_date: null });
    expect(document.querySelector(".goal-effort")).toBeNull();
  });

  it("sans objectif : « Définir », accentué (ux-d18)", () => {
    render(
      <UltimateTargetCard ultimateTarget={null} netWorth={netWorth} projection={null} properties={[]} propertyUpdates={[]}
        onTargetSet={vi.fn()} currency="EUR" rate={null} />,
    );
    expect(screen.getByRole("button", { name: /Définir un objectif long terme/ })).toBeInTheDocument();
  });
});
