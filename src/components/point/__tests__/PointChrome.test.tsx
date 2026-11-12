import { describe, it, expect, afterEach } from "vitest";
import { placeToast } from "../PointChrome";

// Revue du 12/11/2026 : au téléphone, le toast posé sous la barre du haut
// recouvrait « Retour » ; un doigt qui visait Retour tapait « Annuler ».

function frame(rects: Record<string, Partial<DOMRect>>): HTMLElement {
  const root = document.createElement("div");
  for (const [cls, r] of Object.entries(rects)) {
    const el = document.createElement("div");
    el.className = cls;
    el.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...r }) as DOMRect;
    root.appendChild(el);
  }
  return root;
}

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

afterEach(() => {
  document.documentElement.style.removeProperty("--toast-top");
  document.documentElement.style.removeProperty("--toast-bottom");
});

describe("placeToast — la confirmation ne couvre aucune commande du point", () => {
  it("plein écran : juste au-dessus de la barre d'action du bas (rien d'interactif en haut n'est couvert)", () => {
    const innerHeight = window.innerHeight;
    placeToast(frame({ "pt-panel": { top: 0, width: 390 }, "pt-top": { bottom: 56 }, "pt-actions": { top: innerHeight - 90 } }));
    expect(css("--toast-top")).toBe("auto");
    expect(css("--toast-bottom")).toBe("98px");
  });

  it("plein écran sans barre d'action (mise à jour en cours) : sous la barre du haut", () => {
    placeToast(frame({ "pt-panel": { top: 0, width: 390 }, "pt-top": { bottom: 56 } }));
    expect(css("--toast-top")).toBe("62px");
    expect(css("--toast-bottom")).toBe("");
  });

  it("panneau centré (ordinateur) : la place par défaut, en haut de la fenêtre", () => {
    placeToast(frame({ "pt-panel": { top: 80, width: 560 }, "pt-top": { bottom: 136 }, "pt-actions": { top: 700 } }));
    expect(css("--toast-top")).toBe("");
    expect(css("--toast-bottom")).toBe("");
  });
});
