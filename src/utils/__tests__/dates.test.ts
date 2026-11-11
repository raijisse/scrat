import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { todayLocalIso, localIsoDate } from "../dates";

// Paris est en avance sur UTC : entre 0 h et 1-2 h, toISOString() renvoie
// encore la veille. C'est exactement le créneau où une saisie tombait sur le
// mauvais jour (voire le mauvais mois au 1er, la mauvaise année au 1er janvier).
const previousTz = process.env.TZ;
beforeAll(() => { process.env.TZ = "Europe/Paris"; });
afterAll(() => { process.env.TZ = previousTz; });
afterEach(() => { vi.useRealTimers(); });

describe("todayLocalIso", () => {
  it("à 0 h 30 le 1er janvier à Paris, renvoie le 1er janvier et non le 31 décembre", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-12-31T23:30:00Z")); // 00:30 le 1er janvier à Paris
    expect(new Date().toISOString().slice(0, 10)).toBe("2025-12-31"); // l'ancien calcul
    expect(todayLocalIso()).toBe("2026-01-01");
  });

  it("en journée, coïncide avec la date UTC", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T10:00:00Z"));
    expect(todayLocalIso()).toBe("2026-06-15");
  });
});

describe("localIsoDate", () => {
  it("formate une date locale en AAAA-MM-JJ avec zéros", () => {
    expect(localIsoDate(new Date(2026, 2, 5, 0, 10))).toBe("2026-03-05");
    expect(localIsoDate(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });
});
