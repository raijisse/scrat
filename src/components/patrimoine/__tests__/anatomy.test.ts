import { describe, it, expect } from "vitest";
import { anatomy } from "../anatomy";

const seg = (a: ReturnType<typeof anatomy>, key: string) => a.segs.find((s) => s.key === key);

describe("anatomie d'un compte — une barre, de 0 à l'objectif", () => {
  it("CTO en plus-value : versé net, plus-value nette d'impôt, impôt, reste jusqu'à l'objectif", () => {
    const a = anatomy({ balance: 11881.34, versed: 9691, tax: 749, target: 15000 });
    expect(a.scale).toBe(15000);
    expect(seg(a, "verse")).toMatchObject({ from: 0, to: 9691 });
    expect(seg(a, "gain")).toMatchObject({ from: 9691, to: 11881.34 - 749 });
    expect(seg(a, "tax")).toMatchObject({ from: 11881.34 - 749, to: 11881.34 });
    expect(seg(a, "rest")).toMatchObject({ from: 11881.34, to: 15000 });
    expect(a.net).toBeCloseTo(11132.34, 2);
    // Les segments sont contigus et dans l'ordre.
    for (let i = 1; i < a.segs.length; i++) expect(a.segs[i].from).toBeCloseTo(a.segs[i - 1].to, 6);
  });

  it("PER : l'impôt de sortie dépasse la plus-value, il mord sur le versé", () => {
    const a = anatomy({ balance: 5225, versed: 4600, tax: 1500, target: 0 });
    expect(seg(a, "verse")).toMatchObject({ from: 0, to: 3725 });
    expect(seg(a, "gain")).toBeUndefined();
    expect(seg(a, "tax")).toMatchObject({ from: 3725, to: 5225 });
    expect(seg(a, "rest")).toBeUndefined();
    expect(a.scale).toBe(5225);
  });

  it("moins-value : la valeur, puis la perte jusqu'au versé ; pas d'impôt", () => {
    const a = anatomy({ balance: 1209, versed: 1920, tax: 0, target: 0 });
    expect(seg(a, "verse")).toMatchObject({ from: 0, to: 1209 });
    expect(seg(a, "loss")).toMatchObject({ from: 1209, to: 1920 });
    expect(seg(a, "tax")).toBeUndefined();
    expect(a.scale).toBe(1920);
  });

  it("livret sans impôt estimé ni objectif : versé net et intérêts, net de sortie inconnu", () => {
    const a = anatomy({ balance: 20654.8, versed: 18700, tax: null, target: 0 });
    expect(a.segs.map((s) => s.key)).toEqual(["verse", "gain"]);
    expect(a.net).toBeNull();
  });

  it("objectif atteint : pas de reste", () => {
    const a = anatomy({ balance: 10300, versed: 10000, tax: 0, target: 10000 });
    expect(seg(a, "rest")).toBeUndefined();
    expect(a.reached).toBe(true);
  });
});
