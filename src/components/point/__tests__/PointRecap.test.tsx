import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import type { DashboardData } from "../../../types";
import camilleJson from "../../../utils/__tests__/fixtures/camille.all.json";
import { decompose } from "../../../utils/growth";
import { PointRecap } from "../PointRecap";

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
