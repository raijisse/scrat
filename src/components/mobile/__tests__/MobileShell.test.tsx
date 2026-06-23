import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

vi.mock("../../../AppDataContext", () => ({ useAppData: () => ({
  profiles: [{ id: "regis", name: "Régis", color: "#a78bfa" }], currentProfile: "regis", switchProfile: vi.fn(), reload: vi.fn(),
}) }));
vi.mock("../../../PrivacyContext", () => ({ usePrivacy: () => ({ hidden: false, toggle: vi.fn() }) }));
vi.mock("../../SearchPalette", () => ({ SearchPalette: () => null }));
vi.mock("../../OfflineBanner", () => ({ OfflineBanner: () => null }));

import { MobileShell } from "../MobileShell";

describe("MobileShell", () => {
  it("rend top bar + contenu (Outlet) + barre d'onglets", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<MobileShell />}>
            <Route index element={<div>CONTENU_ACCUEIL</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: /accueil/i })).toBeInTheDocument();
    expect(screen.getByText("CONTENU_ACCUEIL")).toBeInTheDocument();
    expect(screen.getByLabelText("Navigation principale")).toBeInTheDocument();
  });
});
