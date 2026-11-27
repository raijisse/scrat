import { describe, it, expect } from "vitest";
import { axisLabel, chartGeometry, layerGeometry, nearestIndex, niceStep, spreadLabels, timeTicks, yScale } from "../apportsGeometry";

describe("axe des montants", () => {
  it("pas ronds", () => {
    expect(niceStep(60_000)).toBe(20_000);
    expect(niceStep(7_000)).toBe(2_500);
    expect(niceStep(0)).toBe(1);
  });
  it("graduations à l'intérieur du domaine, avec une marge", () => {
    const s = yScale([196_000, 255_000]);
    expect(s.ticks).toEqual([200_000, 220_000, 240_000]);
    expect(s.lo).toBeLessThan(196_000);
    expect(s.hi).toBeGreaterThan(255_000);
  });
  it("ne dramatise pas une petite variation : écart minimal de 4 % du montant", () => {
    const s = yScale([250_700, 251_100]);
    expect(s.hi - s.lo).toBeGreaterThanOrEqual(251_100 * 0.04);
  });
  it("une série plate garde un domaine non nul", () => {
    const s = yScale([1000, 1000]);
    expect(s.hi).toBeGreaterThan(s.lo);
  });
  it("étiquettes discrètes en k ou M, sans €", () => {
    const l = (v: number, step: number) => axisLabel(v, step).replace(/\u202f/g, " ");
    expect(l(200_000, 20_000)).toBe("200 k");
    expect(l(2_500, 2_500)).toBe("2,5 k");
    expect(l(1_250_000, 250_000)).toBe("1 250 k");
    expect(l(12_000_000, 2_000_000)).toBe("12 M");
    expect(l(750, 250)).toBe("750");
  });
});

describe("axe du temps", () => {
  it("un repère par mois sur l'année, le premier calé à gauche", () => {
    const t = timeTicks("2026-01-01", "2026-11-11", 976);
    expect(t.map((x) => x.label)).toEqual(["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov."]);
    expect(t[0].anchor).toBe("start");
    expect(t[1].anchor).toBe("middle");
  });
  it("trimestriel en compact (mobile)", () => {
    expect(timeTicks("2026-01-01", "2026-11-11", 280, true).map((x) => x.label)).toEqual(["janv.", "avr.", "juil.", "oct."]);
  });
  it("l'année apparaît en janvier quand la fenêtre change d'année", () => {
    const labels = timeTicks("2025-01-03", "2026-11-11", 976).map((x) => x.label);
    expect(labels).toContain("janv. 26");
    expect(labels[0]).toBe("avr. 25");
  });
  it("hebdomadaire sur un mois", () => {
    const t = timeTicks("2026-10-11", "2026-11-11", 976);
    expect(t[0].label).toBe("11 oct.");
    expect(t.length).toBeGreaterThanOrEqual(4);
  });
  it("le repère calé à gauche ne chevauche pas le suivant", () => {
    const t = timeTicks("2026-01-01", "2026-11-11", 520);
    expect(t[0].label).toBe("janv.");
    expect(t[1].x - t[0].x).toBeGreaterThan("janv.".length * 6.6 + 8 - ("févr.".length * 6.6) / 2 - 1);
  });
  it("saute les repères trop serrés", () => {
    const t = timeTicks("2026-01-01", "2026-11-11", 300);
    for (let i = 1; i < t.length; i++) expect(t[i].x - t[i - 1].x).toBeGreaterThanOrEqual(46);
  });
});

describe("chartGeometry", () => {
  const series = [
    { date: "2026-01-01", value: 100, apports: 100 },
    { date: "2026-01-03", value: 160, apports: 150 },
    { date: "2026-01-05", value: 140, apports: 150 },
  ];
  const box = { width: 108, height: 100, inset: 8, top: 10 };
  it("abscisses sur le temps, le dernier point retiré du bord", () => {
    const g = chartGeometry(series, box)!;
    expect(g.xs).toEqual([0, 50, 100]);
    expect(g.yValue[1]).toBeLessThan(g.yValue[0]); // plus haut = plus petit y
  });
  it("les apports dessinent un escalier (saut le jour du versement)", () => {
    const g = chartGeometry(series, box)!;
    const ya0 = Math.round(g.yApports[0] * 10) / 10;
    expect(g.apportsLine.startsWith(`M0,${ya0} L50,${ya0} L50,`)).toBe(true);
  });
  it("rien à tracer sous deux points", () => {
    expect(chartGeometry(series.slice(0, 1), box)).toBeNull();
  });
  it("nearestIndex", () => {
    expect(nearestIndex([0, 50, 100], 20)).toBe(0);
    expect(nearestIndex([0, 50, 100], 30)).toBe(1);
    expect(nearestIndex([0, 50, 100], 400)).toBe(2);
  });
});

describe("couches de l'accueil", () => {
  // Départ 100 ; +30 versés le 3, +20 de prêt remboursé le 5, +40 de compte ajouté le 5.
  const series = [
    { date: "2026-01-01", value: 100, apports: 100, epargne: 0, pret: 0, ajoutes: 0 },
    { date: "2026-01-03", value: 135, apports: 130, epargne: 30, pret: 0, ajoutes: 0 },
    { date: "2026-01-05", value: 200, apports: 190, epargne: 30, pret: 20, ajoutes: 40 },
  ];
  const box = { width: 108, height: 100, inset: 8, top: 10 };

  it("chaque couche est une aire fermée entre deux escaliers, empilées dans l'ordre", () => {
    const g = chartGeometry(series, box)!;
    const l = layerGeometry(series, g, box.height)!;
    for (const d of [l.base, l.epargne, l.pret, l.ajoutes]) expect(d).toMatch(/^M.* Z$/);
    // Au dernier point : départ < épargne < prêt < ajoutés (y décroissant vers le haut).
    const e = l.ends;
    expect(e.epargne.bottom).toBeCloseTo(g.yOf(100), 6);
    expect(e.epargne.top).toBeCloseTo(g.yOf(130), 6);
    expect(e.pret.top).toBeCloseTo(g.yOf(150), 6);
    expect(e.ajoutes.top).toBeCloseTo(g.yOf(190), 6);
    expect(e.valorisation.top).toBeCloseTo(g.yOf(200), 6);
    expect(l.yStart).toBeCloseTo(g.yOf(100), 6);
  });

  it("l'échelle couvre le départ et chaque frontière", () => {
    const dip = [
      { date: "2026-01-01", value: 100, apports: 100, epargne: 0, pret: 0, ajoutes: 0 },
      { date: "2026-01-05", value: 60, apports: 60, epargne: -40, pret: 0, ajoutes: 0 },
    ];
    const g = chartGeometry(dip, box)!;
    expect(g.scale.lo).toBeLessThanOrEqual(60);
    expect(g.scale.hi).toBeGreaterThanOrEqual(100);
  });

  it("sans couches (fiche compte), pas de géométrie de couches", () => {
    const plain = series.map(({ date, value, apports }) => ({ date, value, apports }));
    expect(layerGeometry(plain, chartGeometry(plain, box)!, box.height)).toBeNull();
  });
});

describe("spreadLabels — libellés de couches sans chevauchement", () => {
  it("garde les positions qui ne se gênent pas", () => {
    expect(spreadLabels([10, 50, 90], 14, 0, 100)).toEqual([10, 50, 90]);
  });
  it("écarte les libellés trop proches, dans l'ordre, sans sortir du cadre", () => {
    const out = spreadLabels([50, 52, 54], 14, 0, 100);
    expect(out[1] - out[0]).toBeGreaterThanOrEqual(14);
    expect(out[2] - out[1]).toBeGreaterThanOrEqual(14);
    expect(out[2]).toBeLessThanOrEqual(100);
    const low = spreadLabels([95, 97, 99], 14, 0, 100);
    expect(low[2]).toBeLessThanOrEqual(100);
    expect(low[1] - low[0]).toBeGreaterThanOrEqual(14);
  });
});
