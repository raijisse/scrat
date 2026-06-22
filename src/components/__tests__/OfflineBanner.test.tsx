import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { OfflineBanner } from "../OfflineBanner";
import { setOffline } from "../../utils/offline";

beforeEach(() => setOffline(false));

describe("OfflineBanner", () => {
  it("rien quand en ligne", () => {
    render(<OfflineBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("affiche le bandeau quand offline", () => {
    render(<OfflineBanner />);
    act(() => setOffline(true));
    expect(screen.getByRole("status")).toHaveTextContent(/hors-ligne/i);
  });
});
