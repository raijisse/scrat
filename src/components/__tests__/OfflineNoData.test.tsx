import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OfflineNoData } from "../OfflineNoData";

describe("OfflineNoData", () => {
  it("affiche le message « Mac injoignable »", () => {
    render(<OfflineNoData onRetry={() => {}} />);
    expect(screen.getByText(/Mac injoignable/i)).toBeTruthy();
  });

  it("le bouton Réessayer déclenche onRetry", () => {
    const onRetry = vi.fn();
    render(<OfflineNoData onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: /réessayer/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
