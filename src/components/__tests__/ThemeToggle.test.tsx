import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeToggle } from "../ThemeToggle";
import { STORAGE_KEY } from "../../utils/theme";

describe("ThemeToggle", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("renders the current theme icon and exposes it via aria-label", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent("☀");
    expect(btn).toHaveAttribute("aria-label", expect.stringContaining("halo"));
  });

  it("clicking toggles between halo and geek", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent("☾");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent("☀");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("halo");
  });

  it("migrates legacy 'charcoal' to 'geek' on mount", () => {
    localStorage.setItem(STORAGE_KEY, "charcoal");
    render(<ThemeToggle />);
    expect(screen.getByRole("button")).toHaveTextContent("☾");
    expect(localStorage.getItem(STORAGE_KEY)).toBe("geek");
  });

  it("applies data-theme attribute on document root when toggled", () => {
    localStorage.setItem(STORAGE_KEY, "halo");
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole("button"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("geek");
  });
});
