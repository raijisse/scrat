import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PrivacyToggle } from "../../PrivacyToggle";
import { TabBar } from "../../shell/TabBar";
import { findAnchor } from "../TourProvider";
import { TOUR_STEPS } from "../tour-steps";

describe("ancres de la visite", () => {
  it("PrivacyToggle porte data-tour=privacy-toggle", () => {
    const { container } = render(<MemoryRouter><PrivacyToggle /></MemoryRouter>);
    expect(container.querySelector('[data-tour="privacy-toggle"]')).not.toBeNull();
  });

  it("la vraie barre d'onglets répond aux cinq étapes de navigation", () => {
    render(<MemoryRouter><TabBar pointCount={3} /></MemoryRouter>);
    for (const s of TOUR_STEPS.slice(0, 5)) expect(findAnchor(s), s.key).not.toBeNull();
  });
});
