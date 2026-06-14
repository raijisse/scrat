import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getStoredFont, setStoredFont, applyFont, FONT_KEY, FONT_STACKS, type Font,
  getStoredScale, setStoredScale, applyScale, SCALE_KEY, SCALE_VALUES, type UiScale,
} from "../appearance";

describe("font preference", () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute("style"); });

  it("defaults to space-grotesk when nothing stored or value unknown", () => {
    expect(getStoredFont()).toBe<Font>("space-grotesk");
    localStorage.setItem(FONT_KEY, "comic-sans");
    expect(getStoredFont()).toBe<Font>("space-grotesk");
  });

  it("round-trips a stored font", () => {
    setStoredFont("inter");
    expect(getStoredFont()).toBe<Font>("inter");
  });

  it("applyFont sets --font-family inline on <html>", () => {
    applyFont("manrope");
    expect(document.documentElement.style.getPropertyValue("--font-family")).toBe(FONT_STACKS["manrope"]);
  });
});

describe("ui scale preference", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="root"></div>';
  });

  it("defaults to normal when nothing stored or value unknown", () => {
    expect(getStoredScale()).toBe<UiScale>("normal");
    localStorage.setItem(SCALE_KEY, "huge");
    expect(getStoredScale()).toBe<UiScale>("normal");
  });

  it("round-trips a stored scale", () => {
    setStoredScale("grand");
    expect(getStoredScale()).toBe<UiScale>("grand");
  });

  it("applyScale sets zoom on #root", () => {
    const root = document.getElementById("root")!;
    const spy = vi.spyOn(root.style, "setProperty");
    applyScale("compact");
    expect(spy).toHaveBeenCalledWith("zoom", String(SCALE_VALUES["compact"]));
  });
});
