import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

const navigate = vi.fn();
vi.mock("react-router-dom", async (orig) => {
  const actual = await orig<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigate };
});
vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }], currentProfile: "regis", switchProfile: vi.fn(), reload: vi.fn(),
}) }));
vi.mock("../../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle: vi.fn() }) }));
vi.mock("../../SearchPalette", () => ({ SearchPalette: () => null }));
vi.mock("../../OfflineBanner", () => ({ OfflineBanner: () => null }));

import { MobileShell } from "../MobileShell";

function touch(x: number, y = 300) { return { touches: [{ clientX: x, clientY: y }] }; }

describe("MobileShell swipe-back", () => {
  it("un swipe bord-gauche → droite déclenche navigate(-1)", () => {
    render(
      <MemoryRouter initialEntries={["/comptes/per"]}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route path="/comptes/:id" element={<div>DETAIL</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const content = screen.getByText("DETAIL").closest("main")!;
    fireEvent.touchStart(content, touch(10));
    fireEvent.touchMove(content, touch(110));
    fireEvent.touchEnd(content);
    expect(navigate).toHaveBeenCalledWith(-1);
  });
});
