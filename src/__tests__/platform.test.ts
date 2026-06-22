import { describe, it, expect } from "vitest";
import { detectIOS } from "../platform";

describe("detectIOS", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

  it("vrai sur iPhone DANS Tauri", () => {
    expect(detectIOS(IPHONE, true)).toBe(true);
  });
  it("faux sur Mac desktop Tauri", () => {
    expect(detectIOS(MAC, true)).toBe(false);
  });
  it("faux hors Tauri (web mobile Safari) — le web garde son chemin same-origin", () => {
    expect(detectIOS(IPHONE, false)).toBe(false);
  });
});
