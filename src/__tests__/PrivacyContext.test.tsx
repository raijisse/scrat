import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PrivacyProvider, usePrivacy, PRIVACY_KEY } from "../PrivacyContext";

function Probe() {
  const { hidden, toggle } = usePrivacy();
  return (
    <div>
      <span data-testid="state">{hidden ? "hidden" : "visible"}</span>
      <button onClick={toggle}>flip</button>
    </div>
  );
}

describe("PrivacyContext", () => {
  beforeEach(() => { localStorage.clear(); });

  it("defaults to visible when nothing stored", () => {
    render(<PrivacyProvider><Probe /></PrivacyProvider>);
    expect(screen.getByTestId("state").textContent).toBe("visible");
  });

  it("reads the stored hidden state on mount", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    render(<PrivacyProvider><Probe /></PrivacyProvider>);
    expect(screen.getByTestId("state").textContent).toBe("hidden");
  });

  it("toggle flips the state and persists it", () => {
    render(<PrivacyProvider><Probe /></PrivacyProvider>);
    fireEvent.click(screen.getByText("flip"));
    expect(screen.getByTestId("state").textContent).toBe("hidden");
    expect(localStorage.getItem(PRIVACY_KEY)).toBe("hidden");
    fireEvent.click(screen.getByText("flip"));
    expect(screen.getByTestId("state").textContent).toBe("visible");
    expect(localStorage.getItem(PRIVACY_KEY)).toBe("visible");
  });

  it("usePrivacy without a provider defaults to visible (no throw)", () => {
    render(<Probe />);
    expect(screen.getByTestId("state").textContent).toBe("visible");
  });
});
