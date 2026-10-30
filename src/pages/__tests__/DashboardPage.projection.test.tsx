import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PerfUnitProvider } from "../../PerfUnitContext";

function daysAgo(n: number): string {
  const t = new Date();
  t.setDate(t.getDate() - n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

/** Une courbe qui monte de 1000 €/mois environ (≈ 33,3 €/jour) sur `days` jours. */
function growing(days: number) {
  return Array.from({ length: days + 1 }, (_, i) => ({
    date: daysAgo(days - i),
    total: 50000 + (i * 1000) / 30,
  }));
}

const data: Record<string, unknown> = {
  profiles: [{ id: "regis", name: "Régis" }],
  currentProfile: "regis",
  isCumul: false,
  accounts: [],
  entries: [],
  projection: null,
  snapshots: [],
  portfolioSnapshots: {},
  allPositions: [],
  properties: [],
  propertyUpdates: [],
  netWorth: { total: 60000, total_savings: 60000, total_equity: 0, properties: [] },
  ultimateTarget: null,
  history: growing(400),
  periodPerf: null,
  allocation: null,
  currency: "EUR",
  reload: vi.fn(),
};

vi.mock("../../AppDataContext", () => ({ useAppData: () => data }));
vi.mock("../../components/MonthlyReviewNudge", () => ({ MonthlyReviewNudge: () => null }));
vi.mock("../../components/EnvelopeTypingBanner", () => ({ EnvelopeTypingBanner: () => null }));

import { DashboardPage } from "../DashboardPage";

function renderPage() {
  return render(
    <MemoryRouter>
      <PerfUnitProvider>
        <DashboardPage />
      </PerfUnitProvider>
    </MemoryRouter>,
  );
}

describe("DashboardPage — projection", () => {
  beforeEach(() => {
    localStorage.clear();
    data.isCumul = false;
    data.history = growing(400);
  });

  it("est désactivée (Off) par défaut", () => {
    const { container } = renderPage();
    expect(container.querySelector(".hero-projection")).toBeNull();
    expect(screen.getByRole("button", { name: "Off" })).toHaveClass("on");
  });

  it("affiche la ligne de projection quand l'horizon stocké est 60", () => {
    localStorage.setItem("scrat.projection.horizon", "60");
    const { container } = renderPage();
    const line = container.querySelector(".hero-projection");
    expect(line).not.toBeNull();
    expect(line!.textContent).toMatch(/^≈ .+ en .+ · rythme \+.+\/mois$/);
    expect(screen.getByRole("button", { name: "+5a" })).toHaveClass("on");
  });

  it("persiste l'horizon choisi et affiche la ligne au clic", () => {
    const { container } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "+2a" }));
    expect(container.querySelector(".hero-projection")).not.toBeNull();
    expect(localStorage.getItem("scrat.projection.horizon")).toBe("24");
  });

  it("ignore une valeur stockée hors liste", () => {
    localStorage.setItem("scrat.projection.horizon", "7");
    const { container } = renderPage();
    expect(container.querySelector(".hero-projection")).toBeNull();
    expect(screen.getByRole("button", { name: "Off" })).toHaveClass("on");
  });

  it("désactive les onglets quand l'historique couvre moins de 3 mois", () => {
    data.history = growing(40);
    localStorage.setItem("scrat.projection.horizon", "60");
    const { container } = renderPage();
    expect(screen.getByRole("button", { name: "+1a" })).toBeDisabled();
    expect(container.querySelector(".hero-projection")).toBeNull();
    // « Off » reste actif et sélectionné : un horizon stocké ne reste pas surligné.
    expect(screen.getByRole("button", { name: "Off" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Off" })).toHaveClass("on");
    expect(screen.getByRole("button", { name: "+5a" })).not.toHaveClass("on");
  });

  it("fonctionne en vue cumulée", () => {
    data.isCumul = true;
    localStorage.setItem("scrat.projection.horizon", "36");
    const { container } = renderPage();
    expect(container.querySelector(".hero-projection")!.textContent).toContain("≈");
  });
});
