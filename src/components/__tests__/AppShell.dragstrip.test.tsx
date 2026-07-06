import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "../AppShell";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    profiles: [], currentProfile: "", switchProfile: () => {},
    accounts: [], loading: false, reload: () => {},
  }),
}));
vi.mock("../../utils/reviewReminder", () => ({ useReviewReminder: () => {} }));
vi.mock("../SearchPalette", () => ({ SearchPalette: () => null }));
vi.mock("../OfflineBanner", () => ({ OfflineBanner: () => null }));

describe("AppShell — bande de drag Overlay", () => {
  it("rend la bande data-tauri-drag-region (seule poignée de la fenêtre macOS)", () => {
    // Régression « fenêtre indéplaçable » : en titleBarStyle Overlay, la bande
    // du haut n'est que du padding (la Topbar est display:none sur desktop).
    // Cette bande dédiée est la poignée ; elle n'est AFFICHÉE que sous la
    // classe .tauri (cf. AppShell.css) donc inerte sur le web.
    const { container } = render(
      <MemoryRouter>
        <AppShell />
      </MemoryRouter>,
    );
    const strip = container.querySelector(".appshell-dragstrip");
    expect(strip).toBeTruthy();
    expect(strip!.hasAttribute("data-tauri-drag-region")).toBe(true);
  });
});
