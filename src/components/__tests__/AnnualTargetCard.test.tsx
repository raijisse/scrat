import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { AnnualTargetCard } from "../AnnualTargetCard";
import type { AnnualTotal } from "../../utils/objectives";

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s/g, "");
const total: AnnualTotal = {
  target: 13000, base: 11800, current: 13100, done: 1300, saved: 900, planned: 1500, remaining: 500,
  counted: 1000, beyond: 300, beyondLabels: ["Livret A"], pct: 66.67, reached: false, baseSince: null,
};

describe("AnnualTargetCard — trois chiffres qui s'additionnent", () => {
  it("+compté sur prévu, reste = prévu − compté, dépassement dit à part", () => {
    const { container } = render(<AnnualTargetCard total={total} currency="EUR" year={2026} />);
    const text = norm(container.textContent);
    expect(text).toMatch(/\+1000€en2026,sur1500€prévus/);
    expect(text).toMatch(/baseau1erjanvier2026/);
    expect(text).toMatch(/Reste500€/);
    expect(text).toMatch(/\+300€au-delàdelacibledeLivretA/);
  });
  it("sans dépassement, pas de ligne en plus", () => {
    const { container } = render(<AnnualTargetCard total={{ ...total, beyond: 0, beyondLabels: [], done: 1000 }} currency="EUR" year={2026} />);
    expect(norm(container.textContent)).not.toMatch(/au-delà/);
  });
});

describe("AnnualTargetCard — la base dit sa vraie date", () => {
  it("comptes entrés dans le suivi en cours d'année : la date, ou « à l'entrée dans le suivi »", () => {
    const one = render(<AnnualTargetCard total={{ ...total, baseSince: "2026-06-12" }} currency="EUR" year={2026} />);
    expect(norm(one.container.textContent)).toMatch(/baseau12juin2026/);
    one.unmount();
    const mixed = render(<AnnualTargetCard total={{ ...total, baseSince: "mixed" }} currency="EUR" year={2026} />);
    expect(norm(mixed.container.textContent)).toMatch(/baseàl'entréedanslesuivi/);
  });
});
