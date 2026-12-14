import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";
import { projectPlan, type PlanInput } from "../../../utils/projectPlan";
import { ProjectHead } from "../ProjectHead";

const TODAY = "2026-12-10";
const LOAN = { rate: 0.04, months: 300, payment: 2000, principal: null };
const flat = (v: number) => Array.from({ length: 1201 }, () => v);
const plan = (o: Partial<PlanInput>) =>
  projectPlan({ price: null, month: null, notaryRate: 0.075, loan: LOAN, savings: flat(200_000), resale: flat(50_000), today: TODAY, ...o });
/** Texte sans espaces : Money sépare le chiffre et « € » par le CSS. */
const text = () => (document.body.textContent ?? "").replace(/[\s  ]+/g, "");

describe("ProjectHead", () => {
  it("budget: the figure and the rate range", () => {
    render(<ProjectHead plan={plan({ month: "2027-06" })} currency="EUR" />);
    expect(text()).toContain("Budgetd'achat585k€");
    expect(text()).toContain("entre551k€(5%)et625k€(3%)");
  });

  it("date: « Possible en » with the month and year, and the range of dates", () => {
    const savings = Array.from({ length: 1201 }, (_, k) => 150_000 + 2_000 * k);
    render(<ProjectHead plan={plan({ price: 600_000, savings })} currency="EUR" />);
    expect(text()).toContain("Possibleenoct.2029");
    expect(text()).toMatch(/entre\S+\(3%\)et\S+\(5%\)/);
  });

  it("date already reached: no range repeating the same month", () => {
    render(<ProjectHead plan={plan({ price: 300_000 })} currency="EUR" />);
    expect(text()).toContain("Possibleendéc.2026");
    expect(text()).not.toContain("entre");
  });

  it("date never reached: « — »", () => {
    const { container } = render(<ProjectHead plan={plan({ price: 5_000_000 })} currency="EUR" />);
    expect(text()).toContain("—");
    expect(text()).not.toContain("Possible");
    expect(container.textContent).not.toContain("NaN");
  });

  it("gap >= 0: « Ça passe » in green with the signed surplus", () => {
    const { container } = render(<ProjectHead plan={plan({ price: 500_000, month: "2029-06" })} currency="EUR" />);
    expect(text()).toContain("Çapasse+85k€");
    expect(container.querySelector(".money-pos")).not.toBeNull();
    expect(text()).not.toContain("Épargneenplus");
  });

  it("gap < 0: « Il manque » in red, then the levers", () => {
    const { container } = render(<ProjectHead plan={plan({ price: 600_000, month: "2029-06" })} currency="EUR" />);
    expect(text()).toContain("Ilmanque15k€");
    expect(container.querySelector(".money-neg")).not.toBeNull();
    expect(text()).toContain("Épargne540€/mois");
    expect(text()).not.toContain("Épargneenplus");
    expect(text()).not.toContain("tumets");
    expect(text()).toContain("oumensualité2090€/mois");
  });

  it("the saving line compares what is needed with what goes in each month", () => {
    const savings = Array.from({ length: 1201 }, (_, k) => 200_000 + 1_000 * k);
    render(<ProjectHead plan={plan({ price: 600_000, month: "2029-06", savings })} currency="EUR" />);
    expect(text()).toContain("Épargne540€/mois·tumets1000€/mois");
  });

  it("gap < 0 with a reachable date: « ou date » with the year", () => {
    const savings = Array.from({ length: 1201 }, (_, k) => 150_000 + 2_000 * k);
    render(<ProjectHead plan={plan({ price: 600_000, month: "2027-06", savings })} currency="EUR" />);
    expect(text()).toContain("oudateoct.2029");
  });

  it("gap: both ends of the range are signed", () => {
    render(<ProjectHead plan={plan({ price: 575_000, month: "2029-06" })} currency="EUR" />);
    expect(text()).toContain("Çapasse+10k€");
    expect(text()).toContain("entre-24k€(5%)et+50k€(3%)");
  });

  it("compact hides the levers", () => {
    render(<ProjectHead plan={plan({ price: 600_000, month: "2029-06" })} currency="EUR" compact />);
    expect(text()).toContain("Ilmanque15k€");
    expect(text()).not.toContain("Épargne540");
  });

  it("a loan by amount shows « ou emprunt »", () => {
    const loan = { rate: 0.04, months: 300, payment: null, principal: 380_000 };
    render(<ProjectHead plan={plan({ price: 600_000, month: "2029-06", loan })} currency="EUR" />);
    expect(text()).toContain("ouemprunt");
    expect(text()).not.toContain("oumensualité");
  });

  it("no loan: only the levers that exist", () => {
    render(<ProjectHead plan={plan({ price: 600_000, month: "2029-06", loan: null, notaryRate: 0 })} currency="EUR" />);
    expect(text()).toMatch(/Épargne\d+€\/mois/);
    expect(text()).not.toContain("oumensualité");
    expect(text()).not.toContain("ouemprunt");
  });

  it("discreet mode: no amount is visible", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      for (const p of [plan({ month: "2027-06" }), plan({ price: 500_000, month: "2029-06" }), plan({ price: 600_000, month: "2029-06" })]) {
        const { unmount } = render(<PrivacyProvider><ProjectHead plan={p} currency="EUR" /></PrivacyProvider>);
        expect(text()).not.toMatch(/585|551|625|85k|15k|540|2090|\d{3}/);
        unmount();
      }
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });
});
