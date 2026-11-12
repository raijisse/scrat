import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ServerSetup } from "../ServerSetup";
import { getPeer } from "../../utils/peer";

beforeEach(() => localStorage.clear());

describe("ServerSetup", () => {
  it("enregistre l'URL+token (normalisée) et appelle onSaved", () => {
    const onSaved = vi.fn();
    render(<ServerSetup onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Adresse du serveur/i), { target: { value: "https://mac.tail.ts.net/settings" } });
    fireEvent.change(screen.getByLabelText(/Code d'accès/i), { target: { value: "  tok42  " } });
    fireEvent.click(screen.getByRole("button", { name: /connecter/i }));
    expect(getPeer()).toEqual({ url: "https://mac.tail.ts.net", token: "tok42" }); // URL réduite à l'origine
    expect(onSaved).toHaveBeenCalled();
  });

  it("n'enregistre rien si un champ est vide", () => {
    const onSaved = vi.fn();
    render(<ServerSetup onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Adresse du serveur/i), { target: { value: "https://mac" } });
    fireEvent.click(screen.getByRole("button", { name: /connecter/i }));
    expect(getPeer()).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("parle de « serveur » et de « code d'accès », jamais de Mac ni de Tailscale (comm12)", () => {
    render(<ServerSetup onSaved={() => {}} />);
    expect(screen.getByText("Où trouver mon code d'accès ?")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("https://scrat.example.org")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bMac\b|Tailscale|tail\.ts\.net/);
  });
});
