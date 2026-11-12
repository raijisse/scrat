import { describe, it, expect } from "vitest";
import {
  EXPIRY_CHOICES, expiryIso, expiryLabel, isExpired, isLegacy, shareTargets, shareUrl, sortShares, targetLabel,
} from "../shareModel";
import type { Household, Profile, ShareLink } from "../../../types";

const NOW = new Date("2026-11-12T10:00:00Z");
const link = (over: Partial<ShareLink> = {}): ShareLink => ({
  id: "s1", token: "abc123", label: "Parents", created_at: "2026-11-01T10:00:00Z", ...over,
});
const profiles: Profile[] = [
  { id: "camille", name: "Camille", color: "" },
  { id: "sam", name: "Sam", color: "" },
];
const households = [{ id: "f", label: "Camille & Sam", parts: 2, declarants: [] }] as unknown as Household[];

describe("shareUrl", () => {
  it("le serveur + ?token=, sans double barre", () => {
    expect(shareUrl("https://scrat.example.ts.net/", "abc")).toBe("https://scrat.example.ts.net/?token=abc");
    expect(shareUrl("http://localhost:3001", "a b")).toBe("http://localhost:3001/?token=a%20b");
  });
});

describe("cible d'un lien", () => {
  it("lien d'avant le périmètre : ni profil ni foyer", () => {
    expect(isLegacy(link())).toBe(true);
    expect(isLegacy(link({ profile_id: "sam" }))).toBe(false);
    expect(isLegacy(link({ household_id: "f" }))).toBe(false);
  });

  it("libellé : le profil, le foyer, ou tous les profils", () => {
    expect(targetLabel(link({ profile_id: "sam" }), profiles, households)).toBe("Sam");
    expect(targetLabel(link({ household_id: "f" }), profiles, households)).toBe("Foyer Camille & Sam");
    expect(targetLabel(link(), profiles, households)).toBe("Tous les profils");
    expect(targetLabel(link({ profile_id: "zzz" }), profiles, households)).toBe("zzz");
  });

  it("un foyer déjà nommé « Foyer … » ne le répète pas", () => {
    const named = [{ id: "g", label: "Foyer Martin", parts: 2, declarants: [] }] as unknown as Household[];
    expect(targetLabel(link({ household_id: "g" }), profiles, named)).toBe("Foyer Martin");
  });

  it("options : chaque profil, puis chaque foyer", () => {
    expect(shareTargets(profiles, households)).toEqual([
      { value: "p:camille", label: "Camille" },
      { value: "p:sam", label: "Sam" },
      { value: "h:f", label: "Foyer Camille & Sam" },
    ]);
  });
});

describe("expiration", () => {
  it("choix → date RFC 3339, « jamais » → null", () => {
    expect(EXPIRY_CHOICES.map((c) => c.value)).toEqual(["never", "7", "30", "365"]);
    expect(expiryIso("never", NOW)).toBeNull();
    expect(expiryIso("30", NOW)).toBe("2026-12-12T10:00:00.000Z");
  });

  it("libellé court, avec l'année", () => {
    expect(expiryLabel(link(), NOW)).toBe("sans expiration");
    expect(expiryLabel(link({ expires_at: "2026-12-31T23:59:59Z" }), NOW)).toBe("jusqu'au 31 déc. 2026");
    expect(expiryLabel(link({ expires_at: "2026-11-01T00:00:00Z" }), NOW)).toBe("expiré");
    expect(isExpired(link({ expires_at: "2026-11-01T00:00:00Z" }), NOW)).toBe(true);
  });

  it("les liens actifs d'abord, les plus récents en tête", () => {
    const a = link({ id: "a", created_at: "2026-10-01T00:00:00Z" });
    const b = link({ id: "b", created_at: "2026-11-01T00:00:00Z" });
    const old = link({ id: "c", created_at: "2026-11-05T00:00:00Z", expires_at: "2026-11-06T00:00:00Z" });
    expect(sortShares([a, old, b], NOW).map((s) => s.id)).toEqual(["b", "a", "c"]);
  });
});
