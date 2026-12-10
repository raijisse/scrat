import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { DashboardData } from "../../../types";
import camilleJson from "../../../utils/__tests__/fixtures/camille.all.json";
import { decompose } from "../../../utils/growth";
import { PointRecap, type GoalLine } from "../PointRecap";

// Foyer FICTIF de démo (Camille). Le récit « Depuis ton point… » a quitté
// l'accueil : il ne vit plus qu'ici, au moment où il a du sens.
const camille = camilleJson as unknown as DashboardData;

describe("PointRecap — le récit du point", () => {
  it("raconte la période, datée avec l'année, et ne le redit pas dans un encadré", () => {
    const b = decompose(camille, "2026-10-03", "2026-11-12");
    const { container } = render(
      <PointRecap
        eyebrow="Point de novembre"
        breakdown={b}
        steps={[]}
        savedKeys={new Set()}
        recorded={{}}
        equity={{ properties: [], property_updates: [] }}
        elapsedMs={90_000}
        today="2026-11-12"
        currency="EUR"
        isFoyer={false}
        memberOrder={[]}
        names={(id) => id}
        goals={[]}
        annual={null}
        hasPer={false}
        nextMonth="décembre"
        onHome={() => {}}
      />,
    );
    const story = container.querySelector(".ui-narrative");
    expect(story?.textContent).toMatch(/^Depuis le 3 octobre 2026, ton patrimoine/);
    expect(container.querySelectorAll(".ui-narrative")).toHaveLength(1);
    expect(container.querySelector(".ui-callout")).toBeNull();
    expect(container.textContent).not.toMatch(/se rallume/);
  });
});

describe("PointRecap — le projet épinglé", () => {
  const recap = (goals: GoalLine[], isFoyer: boolean) =>
    render(
      <PointRecap
        eyebrow="Point de décembre"
        breakdown={null}
        steps={[]}
        savedKeys={new Set()}
        recorded={{}}
        equity={{ properties: [], property_updates: [] }}
        elapsedMs={60_000}
        today="2026-12-10"
        currency="EUR"
        isFoyer={isFoyer}
        memberOrder={["camille", "sam"]}
        names={(id) => id}
        goals={goals}
        annual={null}
        hasPer={false}
        nextMonth="janvier"
        onHome={() => {}}
      />,
    );

  it("profil : le libellé du projet, avant → après vers son montant", () => {
    const { container } = recap([{ label: "Maison", target: 600_000, targetDate: "2029-06", before: 480_000, after: 486_000 }], false);
    const goal = container.querySelector(".pt-goal") as HTMLElement;
    expect(goal.querySelector(".pt-goal-name")?.textContent).toBe("Maison");
    expect(goal.textContent?.replace(/[\s  ]+/g, "")).toContain("objectif2029:80,0%→81,0%");
    expect(screen.getByRole("progressbar", { name: "Maison" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/long terme/i);
  });

  it("foyer : le prénom puis le projet ; un projet commun épinglé par les deux, sans avatar", () => {
    const { container } = recap(
      [
        { profileId: "sam", name: "Sam", label: "Objectif patrimoine", target: 200_000, targetDate: null, before: 100_000, after: 110_000 },
        { name: "Camille & Sam", label: "Maison", target: 600_000, targetDate: "2029-06", before: 1, after: 2 },
      ],
      true,
    );
    const names = [...container.querySelectorAll(".pt-goal-name")].map((n) => n.textContent);
    expect(names).toEqual(["Sam · Objectif patrimoine", "Camille & Sam · Maison"]);
    expect(container.querySelectorAll(".pt-goal .ui-av")).toHaveLength(1);
    expect(screen.getByRole("progressbar", { name: "Objectif patrimoine de Sam" })).toBeInTheDocument();
  });
});
