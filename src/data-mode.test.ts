import { describe, it, expect } from "vitest";
import { chooseDataMode } from "./data-mode";

describe("chooseDataMode", () => {
  it("uses local invoke on desktop Tauri with no remote URL", () => {
    expect(chooseDataMode(true, "")).toBe("local");
  });
  it("uses remote HTTP when a remote URL is set, even under Tauri (iOS app)", () => {
    expect(chooseDataMode(true, "https://mac.tailXXXX.ts.net")).toBe("remote");
  });
  it("uses remote HTTP in a plain browser (no Tauri)", () => {
    expect(chooseDataMode(false, "")).toBe("remote");
  });
});
