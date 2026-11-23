import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { Pct, withPct } from "../Pct";
import { fmtPct } from "../../../utils/format";

// Les montants passaient par <Money>, les pourcentages restaient en police de
// texte : « 46 % » ×9 sur les objectifs, la légende géo, « Ensemble : … · 56 % ».
// <Pct> est le jumeau de <Money> : chiffres en mono, signe, tonalité.
describe("Pct", () => {
  const text = (ui: React.ReactElement) => render(ui).container.firstElementChild as HTMLElement;

  it("écrit le pourcentage avec fmtPct, dans la police des chiffres (.num)", () => {
    const el = text(<Pct value={46} decimals={0} />);
    expect(el.textContent).toBe(fmtPct(46, { decimals: 0 }));
    expect(el).toHaveClass("num");
  });

  it("signe, décimales et ratio comme fmtPct", () => {
    expect(text(<Pct value={33.5} signed />).textContent).toBe(fmtPct(33.5, { signed: true }));
    expect(text(<Pct value={0.035} ratio decimals={2} />).textContent).toBe(fmtPct(0.035, { ratio: true, decimals: 2 }));
  });

  it("tonalité : pos/neg selon le signe en auto, neutre à zéro", () => {
    expect(text(<Pct value={12.3} tone="auto" />)).toHaveClass("money-pos");
    expect(text(<Pct value={-4} tone="auto" />)).toHaveClass("money-neg");
    expect(text(<Pct value={0.01} tone="auto" />)).toHaveClass("money-neutral");
    expect(text(<Pct value={5} tone="muted" />)).toHaveClass("money-muted");
    expect(text(<Pct value={5} />).className).toBe("num");
  });

  it("taille : les crans de <Money>", () => {
    expect(text(<Pct value={5} size="sm" />)).toHaveClass("money-sm");
  });
});

// Un libellé déjà composé (« 46 % · atteint ») garde son texte ; seul le
// pourcentage passe en chiffres.
describe("withPct", () => {
  it("met le pourcentage d'un libellé en <Pct>, le reste intact", () => {
    const label = `${fmtPct(46, { decimals: 0 })} · atteint`;
    const { container } = render(<p>{withPct(label, 46, { decimals: 0 })}</p>);
    expect(container.textContent).toBe(label);
    expect(container.querySelector(".num")?.textContent).toBe(fmtPct(46, { decimals: 0 }));
  });

  it("un libellé sans le pourcentage ressort tel quel", () => {
    const { container } = render(<p>{withPct("atteint", 250, { decimals: 0 })}</p>);
    expect(container.textContent).toBe("atteint");
    expect(container.querySelector(".num")).toBeNull();
  });
});
