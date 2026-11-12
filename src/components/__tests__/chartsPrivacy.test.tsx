import { describe, it, expect, vi, afterEach } from "vitest";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { render } from "@testing-library/react";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { AccountChart, niceTicks, shortAmount } from "../patrimoine/AccountChart";
import { NetWorthAreaChart } from "../NetWorthAreaChart";

// Recharts ne mesure rien sous jsdom : un conteneur de taille fixe pour voir les axes.
vi.mock("recharts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("recharts")>();
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: ReactNode }) =>
      isValidElement(children) ? cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 600, height: 260 }) : null,
  };
});

afterEach(() => localStorage.removeItem(PRIVACY_KEY));
// La transition d'horizon mesure la courbe : jsdom n'a pas getBBox.
(SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox ??= () => ({ x: 0, y: 0, width: 600, height: 260 }) as DOMRect;

const series = [
  { date: "2026-06-01", value: 17_100, apports: 17_000 },
  { date: "2026-08-01", value: 17_900, apports: 17_500 },
  { date: "2026-11-01", value: 18_900, apports: 18_200 },
];
const nw = [
  { t: Date.UTC(2026, 5, 1), label: "1 juin", value: 140_000 },
  { t: Date.UTC(2026, 10, 1), label: "1 nov.", value: 180_000 },
  { t: Date.UTC(2027, 10, 1), label: "nov. 2027", projected: 230_000 },
];

const withPrivacy = (hidden: boolean, node: ReactNode) => {
  if (hidden) localStorage.setItem(PRIVACY_KEY, "hidden");
  return render(<PrivacyProvider>{node}</PrivacyProvider>);
};

describe("Mode confidentialité : aucune échelle de montant sur les courbes", () => {
  it("fiche compte : l'axe des valeurs disparaît, les mois restent", () => {
    const shown = withPrivacy(false, <AccountChart series={series} currency="EUR" />);
    expect(shown.container.querySelectorAll(".acct-chart-ylab").length).toBeGreaterThan(1);
    shown.unmount();
    const { container } = withPrivacy(true, <AccountChart series={series} currency="EUR" />);
    expect(container.querySelectorAll(".acct-chart-ylab")).toHaveLength(0);
    const texts = [...container.querySelectorAll("svg text")].map((t) => t.textContent ?? "");
    expect(texts.some((t) => /juin|août|nov/.test(t))).toBe(true);
    expect(texts.filter((t) => /\d\s?k\b|€/.test(t))).toEqual([]);
  });

  it("Objectifs (axe Y de la projection) : graduations masquées", () => {
    const shown = withPrivacy(false, <NetWorthAreaChart data={nw} currency="EUR" axisY />);
    const ticks = () => [...document.querySelectorAll(".recharts-yAxis-tick-labels text")].map((t) => t.textContent ?? "");
    expect(ticks().some((t) => /k/.test(t))).toBe(true);
    shown.unmount();
    withPrivacy(true, <NetWorthAreaChart data={nw} currency="EUR" axisY />);
    expect(ticks().filter((t) => /\d/.test(t))).toEqual([]);
  });
});

describe("Graduations de la fiche compte", () => {
  it("deux graduations voisines ne portent jamais la même étiquette (17,5 k ≠ 18 k)", () => {
    for (const [lo, hi] of [[16_800, 19_200], [12_000, 26_000], [400, 1_600], [1_150_000, 1_420_000]]) {
      const ticks = niceTicks(lo, hi);
      const step = ticks[1] - ticks[0];
      const labels = ticks.map((v) => shortAmount(v, step));
      expect(new Set(labels).size, `${lo}–${hi} : ${labels.join(" | ")}`).toBe(labels.length);
    }
    expect(shortAmount(17_500, 500)).toBe("17,5 k");
    expect(shortAmount(25_000, 5_000)).toBe("25 k");
    expect(shortAmount(12_500, 2_500)).toBe("12,5 k");
  });
});
