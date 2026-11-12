import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("../../utils/peer", () => ({
  getPeer: vi.fn(),
  setPeer: vi.fn(),
  clearPeer: vi.fn(),
}));

import { ServerSetup } from "../ServerSetup";
import { getPeer, setPeer, clearPeer } from "../../utils/peer";

const peer = { getPeer: vi.mocked(getPeer), setPeer: vi.mocked(setPeer), clearPeer: vi.mocked(clearPeer) };

const reloadSpy = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  reloadSpy.mockClear();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, reload: reloadSpy },
  });
});

describe("ServerSetup en mode modal (menu natif « Serveur… »)", () => {
  it("affiche le backend courant depuis getPeer", () => {
    peer.getPeer.mockReturnValue({ url: "https://mac.tail.ts.net", token: "tok" });
    render(<ServerSetup asModal onClose={vi.fn()} />);
    expect(screen.getByText(/https:\/\/mac\.tail\.ts\.net/)).toBeTruthy();
  });

  it("affiche « non configuré » sans backend enregistré", () => {
    peer.getPeer.mockReturnValue(null);
    render(<ServerSetup asModal onClose={vi.fn()} />);
    expect(screen.getByText(/non configuré/i)).toBeTruthy();
  });

  it("« Utiliser ce serveur » enregistre le nouveau backend et recharge la page", () => {
    peer.getPeer.mockReturnValue(null);
    render(<ServerSetup asModal onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Adresse du serveur/i), { target: { value: "https://autre.tail.ts.net" } });
    fireEvent.change(screen.getByLabelText(/Code d'accès/i), { target: { value: "newtok" } });
    fireEvent.click(screen.getByRole("button", { name: /utiliser ce serveur/i }));
    expect(peer.setPeer).toHaveBeenCalledWith({ url: "https://autre.tail.ts.net", token: "newtok" });
    expect(window.location.reload).toHaveBeenCalled();
  });

  it("« Réinitialiser » efface le backend et recharge la page", () => {
    peer.getPeer.mockReturnValue({ url: "https://mac.tail.ts.net", token: "tok" });
    render(<ServerSetup asModal onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /réinitialiser/i }));
    expect(peer.clearPeer).toHaveBeenCalled();
    expect(window.location.reload).toHaveBeenCalled();
  });

  it("« Annuler » appelle onClose sans toucher au backend", () => {
    peer.getPeer.mockReturnValue({ url: "https://mac.tail.ts.net", token: "tok" });
    const onClose = vi.fn();
    render(<ServerSetup asModal onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /annuler/i }));
    expect(onClose).toHaveBeenCalled();
    expect(peer.setPeer).not.toHaveBeenCalled();
    expect(peer.clearPeer).not.toHaveBeenCalled();
  });
});
