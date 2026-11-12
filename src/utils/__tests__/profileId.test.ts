import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { slugify, uniqueProfileId, nextProfileColor, resolveCurrentProfile, RESERVED_PROFILE_IDS } from "../profileId";

describe("slugify", () => {
  it("lowercases and strips accents", () => {
    expect(slugify("Eva Rauzy")).toBe("eva-rauzy");
  });

  it("collapses runs of non-alphanumeric characters to a single dash", () => {
    expect(slugify("Jean-Pierre O'Neil")).toBe("jean-pierre-o-neil");
  });

  it("trims leading/trailing dashes", () => {
    expect(slugify("  Éva!!  ")).toBe("eva");
  });

  it("falls back to 'profil' when nothing alphanumeric survives", () => {
    expect(slugify("!!!")).toBe("profil");
    expect(slugify("")).toBe("profil");
  });
});

describe("uniqueProfileId", () => {
  it("returns the plain slug when there is no collision", () => {
    expect(uniqueProfileId("Eva", ["regis"])).toBe("eva");
  });

  it("suffixes -2 on a first collision", () => {
    expect(uniqueProfileId("Eva", ["regis", "eva"])).toBe("eva-2");
  });

  it("keeps incrementing the suffix until unique", () => {
    expect(uniqueProfileId("Eva", ["eva", "eva-2", "eva-3"])).toBe("eva-4");
  });

  it("never yields a name reserved by the data folder (refused by the server)", () => {
    expect(uniqueProfileId("Cache", [])).toBe("cache-2");
    expect(uniqueProfileId("Config", [])).toBe("config-2");
  });

  it("reserved list mirrors storage::RESERVED_PROFILE_IDS (Rust)", () => {
    const rs = fs.readFileSync(path.resolve(process.cwd(), "src-tauri/src/storage/model.rs"), "utf-8");
    const m = rs.match(/RESERVED_PROFILE_IDS: &\[&str\] = &\[([^\]]*)\]/);
    expect(m, "constant not found in storage/model.rs").not.toBeNull();
    const rust = [...m![1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    expect([...RESERVED_PROFILE_IDS].sort()).toEqual(rust.sort());
  });
});

describe("nextProfileColor", () => {
  it("returns a distinct color per index and wraps around the palette", () => {
    const first = nextProfileColor(0);
    const second = nextProfileColor(1);
    expect(first).not.toBe(second);
    // Palette has 6 entries — index 6 wraps back to index 0's color.
    expect(nextProfileColor(6)).toBe(first);
  });
});

describe("slugify — ids acceptés par le serveur", () => {
  it("tronque les noms très longs (le serveur refuse au-delà de 64 caractères)", () => {
    const id = slugify("Marie-Charlotte Dupont de la Grande Maison du Haut Village Fleuri");
    expect(id.length).toBeLessThanOrEqual(40);
    expect(id).toMatch(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/);
  });
});

describe("resolveCurrentProfile", () => {
  const P = [
    { id: "alice", name: "Alice", color: "#000" },
    { id: "bob", name: "Bob", color: "#000" },
  ];

  it("garde le profil mémorisé s'il existe encore", () => {
    expect(resolveCurrentProfile("bob", P)).toBe("bob");
  });

  it("retombe sur le premier profil si le mémorisé a disparu ou n'existe pas", () => {
    expect(resolveCurrentProfile("zoe", P)).toBe("alice");
    expect(resolveCurrentProfile("", P)).toBe("alice");
  });

  it("installation neuve : aucun profil → chaîne vide (l'onboarding crée le premier)", () => {
    expect(resolveCurrentProfile("", [])).toBe("");
    expect(resolveCurrentProfile("regis", [])).toBe("");
  });

  it("liste inconnue (hors ligne au démarrage) : fait confiance au profil mémorisé", () => {
    expect(resolveCurrentProfile("bob", null)).toBe("bob");
  });
});
