import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { NetWorthHero } from "../../home/NetWorthHero";
import { PrivacyToggle } from "../../PrivacyToggle";

describe("data-tour anchors (cheap targets)", () => {
  it("NetWorthHero exposes data-tour=dashboard-perf", () => {
    const { container } = render(
      <MemoryRouter>
        <NetWorthHero
          total={1000} currency="EUR" isFoyer={false} period="YTD" onPeriodChange={() => {}} parts={null}
          sinceText="" perf={null} showPerf={false} perfPeriodLabel="" asOf="2026-11-11" netExit={null} story={null} chart={null}
        />
      </MemoryRouter>,
    );
    expect(container.querySelector('[data-tour="dashboard-perf"]')).not.toBeNull();
  });

  it("PrivacyToggle exposes data-tour=privacy-toggle", () => {
    const { container } = render(<MemoryRouter><PrivacyToggle /></MemoryRouter>);
    expect(container.querySelector('[data-tour="privacy-toggle"]')).not.toBeNull();
  });
});
