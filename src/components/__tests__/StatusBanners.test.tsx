import { describe, it, expect, vi, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { setOffline } from "../../utils/offline";

vi.mock("../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis" }, { id: "anna", name: "Anna" }],
  currentProfile: "regis", isCumul: true, cumulProfiles: ["regis", "anna"],
  cumulMissing: [], cumulError: null, exitCumul: vi.fn(),
}) }));

import { StatusBanners } from "../StatusBanners";

afterEach(() => act(() => setOffline(false)));

describe("StatusBanners", () => {
  it("hors ligne + cumul : les deux bandeaux dans UN seul conteneur collant, hors-ligne d'abord", () => {
    setOffline(true);
    const { container } = render(<StatusBanners />);
    const wrap = container.querySelector(".status-banners")!;
    expect(wrap).not.toBeNull();
    const kids = Array.from(wrap.children).map((c) => c.className);
    expect(kids).toEqual(["offline-banner", "cumul-banner"]);
  });
});
