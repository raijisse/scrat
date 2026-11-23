import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { scrollToAnchor } from "../scrollToAnchor";

// jsdom n'a pas de mise en page : on donne à chaque élément la position voulue.
function place(el: HTMLElement, top: number, height = 0) {
  el.getBoundingClientRect = () => ({ top: top - window.scrollY, bottom: top - window.scrollY + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) });
}

let frames: FrameRequestCallback[] = [];
const tick = (ms = 16) => {
  vi.advanceTimersByTime(ms);
  const due = frames;
  frames = [];
  due.forEach((f) => f(Date.now()));
};

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frames.push(f); return frames.length; });
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 5000 });
  window.scrollY = 0;
  window.scrollTo = vi.fn((_x: number | ScrollToOptions, y?: number) => { window.scrollY = y ?? 0; }) as typeof window.scrollTo;
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("scrollToAnchor", () => {
  it("défile jusqu'à la carte, 16 px sous le haut de l'écran", () => {
    document.body.innerHTML = `<section id="sortie"></section>`;
    place(document.getElementById("sortie")!, 2053);
    scrollToAnchor("sortie");
    tick();
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 2037);
  });

  it("au téléphone, l'en-tête collant ne masque pas le haut de la carte", () => {
    document.body.innerHTML = `<header class="topbar"></header><section id="surveiller"></section>`;
    place(document.querySelector(".topbar") as HTMLElement, 0, 56);
    place(document.getElementById("surveiller")!, 3223);
    scrollToAnchor("surveiller");
    tick();
    expect(window.scrollY).toBe(3223 - 56 - 16);
  });

  it("carte pas encore rendue (données en chargement) : attend qu'elle paraisse", () => {
    scrollToAnchor("donnees");
    tick(); tick();
    expect(window.scrollTo).not.toHaveBeenCalled();
    document.body.innerHTML = `<section id="donnees"></section>`;
    place(document.getElementById("donnees")!, 840);
    tick();
    expect(window.scrollY).toBe(824);
  });

  it("suit la carte si le contenu au-dessus la pousse encore, puis s'arrête", () => {
    document.body.innerHTML = `<section id="sortie"></section>`;
    const el = document.getElementById("sortie")!;
    place(el, 1000);
    scrollToAnchor("sortie");
    tick();
    expect(window.scrollY).toBe(984);
    place(el, 1400);
    tick();
    expect(window.scrollY).toBe(1384);
    tick(3000);
    place(el, 1800);
    tick();
    expect(window.scrollY).toBe(1384);
  });

  it("l'utilisateur fait défiler : on ne le ramène plus", () => {
    document.body.innerHTML = `<section id="sortie"></section>`;
    const el = document.getElementById("sortie")!;
    place(el, 1000);
    scrollToAnchor("sortie");
    tick();
    window.dispatchEvent(new Event("touchstart"));
    place(el, 1400);
    tick();
    expect(window.scrollY).toBe(984);
  });

  it("ancre absente : abandonne sans défiler", () => {
    scrollToAnchor("nulle-part");
    for (let i = 0; i < 20; i++) tick(1000);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it("la fonction rendue annule l'attente (changement de page)", () => {
    const cancel = scrollToAnchor("donnees");
    cancel();
    document.body.innerHTML = `<section id="donnees"></section>`;
    place(document.getElementById("donnees")!, 840);
    tick();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
