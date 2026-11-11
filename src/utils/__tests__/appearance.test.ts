import { describe, it, expect, beforeEach, vi } from "vitest";
import * as appearance from "../appearance";
import {
  getStoredScale, setStoredScale, applyScale, SCALE_KEY, SCALE_VALUES, type UiScale,
} from "../appearance";

// La police est fixée par la charte (Instrument Sans + Martian Mono, cf. styles.css).
// Le sélecteur posait en inline une police jamais chargée : il ne doit pas revenir.
describe("police", () => {
  it("n'expose plus de réglage de police", () => {
    expect(Object.keys(appearance).filter((k) => /font/i.test(k))).toEqual([]);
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
