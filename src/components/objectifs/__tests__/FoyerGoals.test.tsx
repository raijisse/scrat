import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { DashboardData } from "../../../types";
import camille from "../../../utils/__tests__/fixtures/camille.all.json";
import sam from "../../../utils/__tests__/fixtures/sam.all.json";
import { FoyerGoals } from "../FoyerGoals";

const MEMBERS = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];
const data = { camille: camille as unknown as DashboardData, sam: sam as unknown as DashboardData };
const ensemble = () => screen.getByText(/^Ensemble/).closest(".ui-callout") as HTMLElement;
const renderGoals = (adjustByOwner?: Record<string, number[]>) =>
  render(<FoyerGoals members={MEMBERS} data={data} currency="EUR" chooseLabel="Choisir" onChoose={vi.fn()} adjustByOwner={adjustByOwner} />);

describe("objectifs du foyer et projets", () => {
  it("sans projet : l'ensemble dit sa date, sans rappel", () => {
    renderGoals();
    expect(ensemble()).toHaveTextContent(/atteint vers/);
    expect(ensemble()).not.toHaveTextContent(/sans les projets/);
  });

  it("avec des projets : chacun et l'ensemble en tiennent compte ; l'ensemble rappelle la date sans eux", () => {
    const { unmount } = renderGoals();
    const plain = ensemble().textContent!;
    const plainSam = within(screen.getByRole("region", { name: "Objectif de Sam" })).getByText(/^Atteint vers/).textContent;
    unmount();
    renderGoals({ camille: [0, -60_000], sam: [0, -40_000] });
    expect(ensemble().textContent).not.toBe(plain);
    expect(ensemble()).toHaveTextContent(/sans les projets/);
    expect(within(screen.getByRole("region", { name: "Objectif de Sam" })).getByText(/^Atteint vers/).textContent).not.toBe(plainSam);
  });
});
