import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";
import type { Project } from "../../../types";
import { projectPlan, type PlanInput } from "../../../utils/projectPlan";
import { ProjectFunding } from "../ProjectFunding";

const TODAY = "2026-12-10";
const LOAN = { rate: 0.04, months: 300, payment: 2000, principal: null };
const flat = (v: number) => Array.from({ length: 1201 }, () => v);
const plan = (o: Partial<PlanInput>) =>
  projectPlan({ price: null, month: null, notaryRate: 0.075, loan: LOAN, savings: flat(200_000), resale: flat(50_000), today: TODAY, ...o });
const house = (o: Partial<Project> = {}): Project => ({
  id: "maison", label: "Maison", amount: 600_000, kind: "property", month: "2029-06", shared: false, keeps_value: true, status: "active",
  done_at: null, modified_at: "2026-12-01T00:00:00Z", loan: LOAN, notary_rate: 0.075, sale: { profile_id: "camille", property_id: "appart" }, ...o,
});
const k = 30; // décembre 2026 → juin 2029
const who = { selfId: "regis", nameOf: (id: string) => ({ regis: "Régis", eva: "Eva" })[id] ?? id };
/** Texte sans espaces : Money sépare le chiffre et « € » par le CSS. */
const text = () => (document.body.textContent ?? "").replace(/[\s  ]+/g, "");

describe("ProjectFunding", () => {
  it("price and date: what is missing, what to gather, the three sources, the saving per month and the levers", () => {
    render(<ProjectFunding project={house()} plan={plan({ price: 600_000, month: "2029-06" })} k={k} sale={null} currency="EUR" />);
    expect(text()).toContain("Ilmanque16k€");
    expect(text()).toContain("Àréunir645k€·prix600k€+frais45k€");
    expect(text()).toContain("Crédit379k€");
    expect(text()).toContain("Revente50k€");
    expect(text()).toContain("Épargne200k€");
    expect(text()).toContain("Épargne540€/mois");
    expect(text()).toContain("oumensualité2090€/mois");
    expect(text()).not.toMatch(/Budgetd'achat|Épargneenplus|Apport/);
    expect(screen.getByRole("img", { name: /Crédit, Revente, Épargne, Manque/ })).toBeInTheDocument();
  });

  it("tapping « Crédit » shows the loan and the range at ±1 point; tapping « Revente » shows value − remaining at the date", () => {
    render(<ProjectFunding project={house()} plan={plan({ price: 600_000, month: "2029-06" })} k={k} sale={{ value: 350_000, crd: 300_000 }} currency="EUR" />);
    expect(text()).not.toContain("25ans");
    fireEvent.click(screen.getByRole("button", { name: "Crédit" }));
    expect(screen.getByRole("button", { name: "Crédit" })).toHaveAttribute("aria-expanded", "true");
    expect(text()).toMatch(/2000€\/mois·4%·25ans·entre-\d+k€\(5%\)et\+\d+k€\(3%\)/);
    fireEvent.click(screen.getByRole("button", { name: "Revente" }));
    expect(text()).not.toContain("25ans");
    expect(text()).toContain("350000€−300000€dûenjuin2029");
  });

  it("a surplus reads « Ça passe » and offers no lever", () => {
    render(<ProjectFunding project={house({ amount: 500_000 })} plan={plan({ price: 500_000, month: "2029-06" })} k={k} sale={null} currency="EUR" />);
    expect(text()).toMatch(/Çapasse\+\d+k€/);
    expect(text()).not.toContain("oumensualité");
    expect(screen.getByRole("img", { name: "Crédit, Revente, Épargne" })).toBeInTheDocument();
  });

  it("a price without a date: the possible month, no « Il manque »", () => {
    const savings = Array.from({ length: 1201 }, (_, i) => 150_000 + 2_000 * i);
    render(<ProjectFunding project={house({ month: null })} plan={plan({ price: 600_000, savings })} k={34} sale={null} currency="EUR" />);
    expect(text()).toContain("Possibleenoct.2029");
    expect(text()).toContain("Àréunir645k€");
    expect(text()).toContain("Tumets2000€/mois");
    expect(text()).not.toContain("Ilmanque");
  });

  it("a date without a price: the purchase budget and the fees, nothing to gather", () => {
    const p = plan({ month: "2029-06" });
    render(<ProjectFunding project={house({ amount: null })} plan={p} k={k} sale={null} currency="EUR" />);
    expect(text()).toContain("Budgetd'achat585k€");
    expect(text()).toMatch(/Fraisdenotaire44k€/);
    expect(text()).not.toContain("Àréunir");
    expect(text()).not.toContain("Ilmanque");
  });

  it("no sale, no loan: only the sources that exist", () => {
    render(<ProjectFunding project={house({ sale: null, loan: null, amount: 300_000 })} plan={plan({ price: 300_000, month: "2029-06", loan: null, resale: [] })} k={k} sale={null} currency="EUR" />);
    expect(screen.queryByRole("button", { name: "Crédit" })).toBeNull();
    expect(text()).not.toContain("Revente");
    expect(text()).toContain("Épargne200k€");
  });

  it("what savings must gather, what is saved today, and who puts what each month", () => {
    const regis = { id: "regis", idle: flat(120_000), savings: Array.from({ length: 1201 }, (_, i) => 120_000 + 1_000 * i), annualRate: 0 };
    const eva = { id: "eva", idle: flat(80_000), savings: Array.from({ length: 1201 }, (_, i) => 80_000 + 350 * i), annualRate: 0 };
    const add = (a: number[], b: number[]) => a.map((v, i) => v + b[i]);
    const p = plan({ price: 600_000, month: "2029-06", savings: add(regis.savings, eva.savings), idle: add(regis.idle, eva.idle), shares: [eva, regis] });
    render(<ProjectFunding project={house()} plan={p} k={k} sale={null} currency="EUR" who={who} />);
    // 645 000 − 378 905 − 50 000 ; 120 000 + 80 000 aujourd'hui.
    expect(text()).toContain("Épargneàréunir216k€·vousavez200k€");
    expect(text()).toContain("vousmettez1350€/mois(toi1000€,Eva350€)");
  });

  it("one person alone: « tu » when it is you, the name otherwise", () => {
    const one = (id: string) =>
      plan({ price: 600_000, month: "2029-06", savings: Array.from({ length: 1201 }, (_, i) => 200_000 + 500 * i), idle: flat(200_000),
        shares: [{ id, idle: flat(200_000), savings: Array.from({ length: 1201 }, (_, i) => 200_000 + 500 * i), annualRate: 0 }] });
    const { unmount } = render(<ProjectFunding project={house()} plan={one("regis")} k={k} sale={null} currency="EUR" who={who} />);
    expect(text()).toContain("tuas200k€");
    expect(text()).toContain("tumets500€/mois");
    expect(text()).not.toContain("(toi");
    unmount();
    render(<ProjectFunding project={house()} plan={one("eva")} k={k} sale={null} currency="EUR" who={who} />);
    expect(text()).toContain("Evaa200k€");
    expect(text()).toContain("Evamet500€/mois");
  });

  it("loan and resale cover everything: no savings to gather", () => {
    render(<ProjectFunding project={house({ amount: 300_000 })} plan={plan({ price: 300_000, month: "2029-06" })} k={k} sale={null} currency="EUR" />);
    expect(text()).not.toContain("àréunir");
  });

  it("discreet mode: no amount is visible", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      render(
        <PrivacyProvider>
          <ProjectFunding project={house()} plan={plan({ price: 600_000, month: "2029-06" })} k={k} sale={{ value: 350_000, crd: 300_000 }} currency="EUR" />
        </PrivacyProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Revente" }));
      expect(text()).not.toMatch(/645|600|379|16k|540|2090|350000/);
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });
});
