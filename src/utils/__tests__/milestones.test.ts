import { describe, it, expect } from "vitest";
import { crossedMilestone, milestoneKey, recordMilestone } from "../milestones";

function memoryStore(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

describe("jalons d'objectif (calc16)", () => {
  it("le plus haut seuil franchi, rien sans mémoire", () => {
    expect(crossedMilestone(40, 80)).toBe(75);
    expect(crossedMilestone(80, 90)).toBeNull();
    expect(crossedMilestone(null, 100)).toBeNull();
  });

  it("une clé par profil : le pourcentage d'Eva ne sert pas de référence à Régis", () => {
    const store = memoryStore();
    expect(milestoneKey("eva", "livret-a")).not.toBe(milestoneKey("regis", "livret-a"));
    recordMilestone("eva", "livret-a", 40, store);
    recordMilestone("regis", "livret-a", 95, store);
    // Eva passe à 60 % : seuil 50 franchi depuis SON 40 %, pas depuis les 95 % de Régis.
    expect(recordMilestone("eva", "livret-a", 60, store)).toBe(50);
    expect(recordMilestone("regis", "livret-a", 101, store)).toBe(100);
  });

  it("première mesure d'un profil : mémorisée sans toast", () => {
    const store = memoryStore();
    expect(recordMilestone("sam", "pea", 80, store)).toBeNull();
    expect(store.getItem(milestoneKey("sam", "pea"))).toBe("80");
  });
});
