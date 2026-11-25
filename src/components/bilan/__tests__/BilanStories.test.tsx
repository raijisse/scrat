import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { BilanStories, type StoryCard } from "../BilanStories";

const cards: StoryCard[] = ["Couverture", "Patrimoine", "Variation"].map((label, i) => ({
  key: `c${i}`,
  label,
  render: ({ next }) => (
    <div>
      <p>{`contenu ${label}`}</p>
      {i === 0 && <button onClick={next}>Découvrir</button>}
    </div>
  ),
}));

// jsdom n'a pas PointerEvent : sans lui, fireEvent.pointer* perd clientX et pointerId.
if (typeof window.PointerEvent === "undefined") {
  class PointerEventShim extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventShim;
}

const current = () => screen.getByRole("progressbar").getAttribute("aria-valuenow");
const key = (k: string) => act(() => void fireEvent.keyDown(window, { key: k }));

describe("BilanStories — lecteur façon stories", () => {
  it("une barre par carte, la première à l'écran", () => {
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} />);
    expect(document.querySelectorAll(".bl-prog-seg")).toHaveLength(3);
    expect(current()).toBe("1");
    expect(screen.getByText("contenu Couverture")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Couverture, 1 sur 3" })).toBeInTheDocument();
  });

  it("→ avance, ← recule, sans dépasser les bornes", () => {
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} />);
    key("ArrowLeft");
    expect(current()).toBe("1");
    key("ArrowRight");
    expect(current()).toBe("2");
    key("ArrowRight");
    key("ArrowRight");
    expect(current()).toBe("3");
    key("ArrowLeft");
    expect(current()).toBe("2");
  });

  it("un bouton de la carte peut faire avancer ; les flèches de côté aussi", () => {
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Découvrir" }));
    expect(current()).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Carte suivante" }));
    expect(current()).toBe("3");
    expect(screen.getByRole("button", { name: "Carte suivante" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Carte précédente" }));
    expect(current()).toBe("2");
  });

  it("Échap et la croix ferment", () => {
    const onClose = vi.fn();
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={onClose} />);
    key("Escape");
    fireEvent.click(screen.getByRole("button", { name: "Fermer le bilan" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("changer de carte ne pose aucune entrée d'historique : Retour ferme le bilan", () => {
    const before = window.history.length;
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} />);
    key("ArrowRight");
    key("ArrowRight");
    expect(window.history.length).toBe(before);
  });

  it("la carte courante se remplit d'elle-même ; la fin de sa barre passe à la suivante", () => {
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} />);
    const run = document.querySelector(".bl-prog-fill--run")!;
    expect(run).not.toBeNull();
    act(() => void fireEvent.animationEnd(run));
    expect(current()).toBe("2");
  });

  it("Espace arrête le défilement automatique", () => {
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} />);
    key(" ");
    expect(document.querySelector(".bl-prog-fill--run")).toBeNull();
  });

  it("le document ne défile plus sous le bilan, et le retrouve à la fermeture", () => {
    const { unmount } = render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} />);
    expect(document.documentElement.style.overflow).toBe("hidden");
    unmount();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("toucher le tiers gauche recule, le reste avance ; glisser vers le bas ferme", () => {
    const onClose = vi.fn();
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={onClose} />);
    const vp = document.querySelector(".bl-viewport")!;
    // jsdom : la scène mesure 0 px, un toucher y compte comme « à droite ».
    fireEvent.pointerDown(vp, { button: 0, pointerId: 1, clientX: 200, clientY: 300 });
    fireEvent.pointerUp(vp, { button: 0, pointerId: 1, clientX: 200, clientY: 300 });
    expect(current()).toBe("2");
    fireEvent.pointerDown(vp, { button: 0, pointerId: 2, clientX: 200, clientY: 100 });
    fireEvent.pointerUp(vp, { button: 0, pointerId: 2, clientX: 205, clientY: 320 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("un glissé parti du bord gauche est le retour du système : il ne recule pas d'une carte", () => {
    render(<BilanStories title="Bilan 2025" cards={cards} onClose={() => {}} initial={1} />);
    const vp = document.querySelector(".bl-viewport")!;
    fireEvent.pointerDown(vp, { button: 0, pointerId: 3, clientX: 8, clientY: 300 });
    fireEvent.pointerUp(vp, { button: 0, pointerId: 3, clientX: 150, clientY: 300 });
    expect(current()).toBe("2");
  });
});
