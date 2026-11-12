import { describe, it, expect, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";
import { AccountChart } from "../AccountChart";

// En mode confidentialité, les graduations « 15 k · 20 k · 25 k » de la courbe
// d'un compte donnaient l'ordre de grandeur du solde masqué partout ailleurs.
const series = [
  { date: "2026-01-01", value: 15000, apports: 14000 },
  { date: "2026-04-01", value: 19000, apports: 16000 },
  { date: "2026-11-01", value: 23600, apports: 17700 },
];

describe("AccountChart — confidentialité", () => {
  afterEach(() => localStorage.removeItem(PRIVACY_KEY));

  it("affiche les graduations de l'axe des montants en temps normal", () => {
    const { container } = render(<AccountChart series={series} currency="EUR" />);
    expect(container.querySelectorAll(".acct-chart-ylab").length).toBeGreaterThan(0);
  });

  it("masque les graduations quand les montants sont cachés", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    const { container } = render(
      <PrivacyProvider>
        <AccountChart series={series} currency="EUR" />
      </PrivacyProvider>,
    );
    expect(container.querySelectorAll(".acct-chart-ylab").length).toBe(0);
    expect(container.textContent).not.toMatch(/\d\s?k/);
  });
});
