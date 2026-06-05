import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PrivacyProvider } from "../../PrivacyContext";
import { PrivacyToggle } from "../PrivacyToggle";

function renderToggle() {
  return render(<PrivacyProvider><PrivacyToggle /></PrivacyProvider>);
}

describe("PrivacyToggle", () => {
  beforeEach(() => { localStorage.clear(); });

  it("starts in 'masquer' state (amounts visible)", () => {
    renderToggle();
    expect(screen.getByRole("button", { name: /masquer les montants/i })).toBeInTheDocument();
  });

  it("flips the accessible label after a click", () => {
    renderToggle();
    fireEvent.click(screen.getByRole("button", { name: /masquer les montants/i }));
    expect(screen.getByRole("button", { name: /afficher les montants/i })).toBeInTheDocument();
  });

  it("reflects aria-pressed", () => {
    renderToggle();
    const btn = screen.getByRole("button", { name: /masquer les montants/i });
    expect(btn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-pressed", "true");
  });
});
