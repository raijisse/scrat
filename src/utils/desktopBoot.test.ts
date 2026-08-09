import { describe, it, expect } from "vitest";
import { chooseDesktopBoot } from "./desktopBoot";

describe("chooseDesktopBoot", () => {
  it("sans peer → setup", () => {
    expect(chooseDesktopBoot(null)).toEqual({ mode: "setup" });
  });
  it("avec peer → client", () => {
    expect(chooseDesktopBoot({ url: "https://s.ts.net", token: "t" }))
      .toEqual({ mode: "client", url: "https://s.ts.net", token: "t" });
  });
});
