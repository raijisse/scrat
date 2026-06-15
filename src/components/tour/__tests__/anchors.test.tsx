import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Hero } from "../../Hero";
import { PrivacyToggle } from "../../PrivacyToggle";

describe("data-tour anchors (cheap targets)", () => {
  it("Hero exposes data-tour=dashboard-perf", () => {
    const { container } = render(
      <Hero netWorth={1000} currency="EUR" annualPctText="10 %" />,
    );
    expect(container.querySelector('[data-tour="dashboard-perf"]')).not.toBeNull();
  });

  it("PrivacyToggle exposes data-tour=privacy-toggle", () => {
    const { container } = render(<MemoryRouter><PrivacyToggle /></MemoryRouter>);
    expect(container.querySelector('[data-tour="privacy-toggle"]')).not.toBeNull();
  });
});
