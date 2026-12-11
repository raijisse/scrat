import { describe, it, expect } from "vitest";
import type { DashboardData, DailyPoint } from "../../../types";
import { apportsOf, householdCurve, memberCurve, type MemberCurve, type ProjectionMember } from "../projectionModel";
import { goalStreams } from "../../../utils/objectives";
import { livretStreams } from "../../../utils/livrets";
import { withPlans } from "../../../utils/plans";
import { INFLATION_RATE, monthsToTargetWithInterest } from "../../../utils/projections";
import camille from "../../../demo/fixtures/camille.json";
import sam from "../../../demo/fixtures/sam.json";

const now = new Date(2026, 10, 25);
const today = "2026-11-25";

function member(id: string, raw: unknown, rate: number | null): ProjectionMember {
  const d = raw as DashboardData;
  const planned = withPlans(d.projection, [], today, d.positions);
  return {
    id, name: id, data: d, netWorth: d.net_worth, projection: planned.projection,
    livrets: livretStreams(d.accounts, planned.projection, d.envelope_summaries, today),
    source: planned.source, rate,
  };
}

describe("courbe du foyer (lot D, P2)", () => {
  it("la somme des projections de chacun, chacun avec son hypothèse", () => {
    const c = member("camille", camille, 0.04);
    const s = member("sam", sam, null);
    const foyer = householdCurve([c, s], 60, now)!;
    const mc = memberCurve(c, 60, now)!;
    const ms = memberCurve(s, 60, now)!;
    expect(foyer.points).toHaveLength(61);
    expect(foyer.points[60].total).toBeCloseTo(mc.points[60].total + ms.points[60].total, 6);
    expect(foyer.monthly).toBeCloseTo(mc.monthly + ms.monthly, 6);
    expect(foyer.allRated).toBe(false);
    expect(foyer.noneRated).toBe(false);
  });

  it("le pointillé part du point affiché : l'écart de jonction est reporté", () => {
    const c = member("camille", camille, 0.04);
    const s = member("sam", sam, 0.04);
    const plain = householdCurve([c, s], 12, now)!;
    const start: DailyPoint = { date: "2026-11-25", total: plain.points[0].total + 100 };
    const shifted = householdCurve([c, s], 12, now, { start })!;
    expect(shifted.points[0]).toMatchObject({ date: "2026-11-25", total: start.total });
    expect(shifted.points[12].total - plain.points[12].total).toBeCloseTo(100, 6);
  });
});

describe("hypothèses en fourchette (lot D, P4)", () => {
  it("rendement ± 2 points : une bande qui s'élargit, le central dedans", () => {
    const c = member("camille", camille, 0.04);
    const curve = memberCurve(c, 60, now)!;
    const end = curve.points[60];
    expect(end.low).toBeLessThan(end.total);
    expect(end.high).toBeGreaterThan(end.total);
    expect(curve.points[0].low).toBe(curve.points[0].total);
    expect(end.high - end.low).toBeGreaterThan(curve.points[12].high - curve.points[12].low);
  });

  it("sans rendement supposé, pas de fourchette (la tendance n'a pas de taux)", () => {
    const curve = memberCurve(member("sam", sam, null), 24, now)!;
    expect(curve.points.every((p) => p.low === p.total && p.high === p.total)).toBe(true);
  });

  it("des apports supposés remplacent les siens", () => {
    const c = member("camille", camille, 0.04);
    const base = memberCurve(c, 24, now)!;
    const more = memberCurve(c, 24, now, base.monthly + 500)!;
    expect(more.monthly).toBeCloseTo(base.monthly + 500, 6);
    expect(more.points[24].total - base.points[24].total).toBeGreaterThan(500 * 24);
    // Sans rendement : la pente prend l'écart.
    const s = member("sam", sam, null);
    const trend = memberCurve(s, 12, now)!;
    const plus = memberCurve(s, 12, now, apportsOf(s) + 245)!;
    expect(plus.monthly - trend.monthly).toBeCloseTo(245, 6);
  });

  it("en euros d'aujourd'hui : chaque mois divisé par l'inflation supposée", () => {
    const c = member("camille", camille, 0.04);
    const cur = householdCurve([c], 60, now)!;
    const real = householdCurve([c], 60, now, { real: true })!;
    expect(real.points[0].total).toBeCloseTo(cur.points[0].total, 6);
    expect(real.points[60].total).toBeCloseTo(cur.points[60].total / Math.pow(1 + INFLATION_RATE, 5), 4);
    expect(real.points[60].high).toBeCloseTo(cur.points[60].high / Math.pow(1 + INFLATION_RATE, 5), 4);
  });
});

/** Mois où les flux de goalStreams (ceux des plans de projets) atteignent `target`. */
const paceOf = (m: ProjectionMember, target: number, apports?: number) =>
  monthsToTargetWithInterest(goalStreams({
    target: { amount: target, target_date: null }, netWorth: m.netWorth, projection: m.projection, properties: m.data.properties,
    propertyUpdates: m.data.property_updates, loans: m.data.loans, rate: m.rate, livrets: m.livrets, now, apports,
  }));
const crossing = (c: MemberCurve, target: number) => c.points.findIndex((p) => p.total >= target);

describe("la courbe et les flux des projets : un seul moteur (Régis, 30/11)", () => {
  it.each([
    ["avec rendement", 0.04],
    ["sans rendement : versements et gains moyens par compte, hors mois exceptionnels", null],
  ])("%s — la courbe croise la cible le mois que donnent les flux", (_, rate) => {
    const c = member("camille", camille, rate);
    const target = c.netWorth!.total + 40000;
    const pace = paceOf(c, target);
    expect(pace).not.toBeNull();
    expect(crossing(memberCurve(c, 240, now)!, target)).toBe(pace);
  });

  it("des apports supposés : les flux suivent la courbe", () => {
    const c = member("camille", camille, null);
    const target = c.netWorth!.total + 40000;
    const apports = apportsOf(c) + 800;
    const pace = paceOf(c, target, apports);
    expect(crossing(memberCurve(c, 240, now, apports)!, target)).toBe(pace);
    expect(pace!).toBeLessThan(paceOf(c, target)!);
  });
});
