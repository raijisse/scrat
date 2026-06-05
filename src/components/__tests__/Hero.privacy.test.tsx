import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { PrivacyProvider, PRIVACY_KEY } from "../../PrivacyContext";
import { Hero } from "../Hero";
import { MASK } from "../../utils/money";

function renderHero() {
  return render(
    <PrivacyProvider>
      <Hero netWorth={142350} currency="EUR" annualPctText="67%" objectiveLabel="2031" />
    </PrivacyProvider>,
  );
}

describe("Hero privacy", () => {
  beforeEach(() => { localStorage.clear(); });

  it("shows the real amount when visible", () => {
    renderHero();
    expect(screen.getByText(/142/)).toBeInTheDocument();
    expect(screen.queryByText(MASK)).not.toBeInTheDocument();
  });

  it("shows the mask when privacy is enabled", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    renderHero();
    expect(screen.getByText(MASK)).toBeInTheDocument();
    expect(screen.queryByText(/142/)).not.toBeInTheDocument();
  });

  it("keeps non-monetary values visible when hidden", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    renderHero();
    expect(screen.getByText("67%")).toBeInTheDocument();
    expect(screen.getByText("2031")).toBeInTheDocument();
  });
});
