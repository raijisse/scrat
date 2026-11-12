import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LoginScreen, loginTheme } from "../LoginScreen";

describe("LoginScreen", () => {
  it("envoie le code d'accès saisi, sans les espaces autour", () => {
    const onSubmit = vi.fn();
    render(<LoginScreen onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("Code d'accès"), { target: { value: "  abc123  " } });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));
    expect(onSubmit).toHaveBeenCalledWith("abc123");
  });

  it("ne soumet pas un champ vide", () => {
    const onSubmit = vi.fn();
    render(<LoginScreen onSubmit={onSubmit} />);
    expect(screen.getByRole("button", { name: "Se connecter" })).toBeDisabled();
  });

  it("annonce l'erreur aux lecteurs d'écran", () => {
    render(<LoginScreen error="Code d'accès refusé." onSubmit={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Code d'accès refusé.");
  });

  // Le tout premier écran d'une installation communautaire : il doit dire où
  // trouver le code, sans supposer un Mac, Tailscale ou Docker.
  it("explique où trouver le code d'accès (journal Docker, config.json, web_token)", () => {
    render(<LoginScreen onSubmit={() => {}} />);
    expect(screen.getByText("Où trouver mon code d'accès ?")).toBeInTheDocument();
    expect(screen.getByText("docker compose logs scrat")).toBeInTheDocument();
    expect(screen.getByText("config.json")).toBeInTheDocument();
    expect(screen.getByText("web_token")).toBeInTheDocument();
  });
});

describe("loginTheme", () => {
  it("suit le thème déjà choisi dans l'app", () => {
    expect(loginTheme("geek", false)).toBe("geek");
    expect(loginTheme("halo", true)).toBe("halo");
  });

  it("sans choix enregistré, suit le réglage clair/sombre du système", () => {
    expect(loginTheme(null, true)).toBe("geek");
    expect(loginTheme(null, false)).toBe("halo");
  });
});
