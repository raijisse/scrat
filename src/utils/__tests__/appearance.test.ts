import { describe, it, expect, beforeEach, vi } from "vitest";
import * as appearance from "../appearance";
import {
  getStoredScale, setStoredScale, applyScale, uiZoom, SCALE_KEY, SCALE_VALUES, type UiScale,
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

  // Sur <body> et non sur #root : les feuilles, bulles et bottom-sheets sont
  // portées dans <body>, hors de #root — en « Grand », un bouton de page
  // faisait 44 px et un champ de feuille 40 px.
  it("applyScale sets zoom on body, so portals scale with the page", () => {
    const spy = vi.spyOn(document.body.style, "setProperty");
    applyScale("compact");
    expect(spy).toHaveBeenCalledWith("zoom", String(SCALE_VALUES["compact"]));
    expect(document.getElementById("root")!.style.getPropertyValue("zoom")).toBe("");
    spy.mockRestore();
  });

  it("applyScale exposes the factor as --ui-zoom on <html> (viewport units)", () => {
    applyScale("grand");
    expect(document.documentElement.style.getPropertyValue("--ui-zoom")).toBe(String(SCALE_VALUES.grand));
    applyScale("normal");
    expect(document.documentElement.style.getPropertyValue("--ui-zoom")).toBe("1");
  });

  it("uiZoom returns the applied factor (1 when nothing applied)", () => {
    document.documentElement.style.removeProperty("--ui-zoom");
    expect(uiZoom()).toBe(1);
    applyScale("grand");
    expect(uiZoom()).toBe(SCALE_VALUES.grand);
  });
});
