import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OfflineNoData } from "../OfflineNoData";

describe("OfflineNoData", () => {
  it("affiche le message « Serveur injoignable », sans parler de Mac", () => {
    render(<OfflineNoData onRetry={() => {}} />);
    expect(screen.getByText(/Serveur injoignable/i)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bMac\b|Tailscale/);
  });

  it("le bouton Réessayer déclenche onRetry", () => {
    const onRetry = vi.fn();
    render(<OfflineNoData onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: /réessayer/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
