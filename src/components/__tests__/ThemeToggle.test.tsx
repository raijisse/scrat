import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeToggle } from "../ThemeToggle";
import { STORAGE_KEY } from "../../utils/theme";

describe("ThemeToggle", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  /** L'icône n'a pas de contenu textuel : on interroge son marqueur data-icon.
   *  C'est plus solide que l'ancien test sur le glyphe ☀, qui cassait au moindre
   *  changement de caractère sans rien dire de l'intention. */
  const iconOf = (btn: HTMLElement) => btn.querySelector("svg")?.getAttribute("data-icon");

  it("renders the current theme icon and exposes it via aria-label", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    const btn = screen.getByRole("button");
    expect(iconOf(btn)).toBe("sun");
    expect(btn).toHaveAttribute("aria-label", expect.stringContaining("halo"));
  });

  it("clicking toggles between halo and geek", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    expect(iconOf(btn)).toBe("moon");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    fireEvent.click(btn);
    expect(iconOf(btn)).toBe("sun");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("halo");
  });

  it("migrates legacy 'charcoal' to 'geek' on mount", () => {
    localStorage.setItem(STORAGE_KEY, "charcoal");
    render(<ThemeToggle />);
    expect(iconOf(screen.getByRole("button"))).toBe("moon");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
  });

  it("applies data-theme attribute on document root when toggled", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole("button"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
  });
});
