import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeToggle } from "../ThemeToggle";
import { STORAGE_KEY } from "../../utils/theme";

describe("ThemeToggle", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("renders the current theme label", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    expect(screen.getByRole("button")).toHaveTextContent(/Halo/);
  });

  it("clicking toggles between halo and geek", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent(/Geek/);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent(/Halo/);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("halo");
  });

  it("migrates legacy 'charcoal' to 'geek' on mount", () => {
    localStorage.setItem(STORAGE_KEY, "charcoal");
    render(<ThemeToggle />);
    expect(screen.getByRole("button")).toHaveTextContent(/Geek/);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
  });

  it("applies data-theme attribute on document root", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    expect(document.documentElement.getAttribute("data-theme")).toBe("halo");
  });
});
