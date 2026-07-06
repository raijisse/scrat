import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Topbar } from "../Topbar";

describe("Topbar", () => {
  it("porte data-tauri-drag-region (barre de titre Overlay → seule poignée de déplacement)", () => {
    // Régression du bug « fenêtre indéplaçable » : en titleBarStyle Overlay la
    // webview intercepte la bande du haut ; sans cet attribut, macOS n'a plus
    // aucune zone de drag (cf. d3fcc2b qui supposait à tort une bande native).
    const { container } = render(
      <MemoryRouter>
        <Topbar />
      </MemoryRouter>,
    );
    const bar = container.querySelector(".topbar");
    expect(bar).toBeTruthy();
    expect(bar!.hasAttribute("data-tauri-drag-region")).toBe(true);
  });
});
