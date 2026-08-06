import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "../AppShell";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    profiles: [], currentProfile: "", switchProfile: () => {}, addProfile: () => {},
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

  it("la capability autorise start-dragging (sans elle, la poignée est refusée par l'ACL)", () => {
    // data-tauri-drag-region déclenche l'IPC start_dragging, qui n'est PAS
    // dans core:window:default (vérifié : 26 permissions, toutes read-only).
    // Sans cette permission explicite, le drag échoue silencieusement.
    // node:fs + process.cwd() (= racine repo sous vitest). NB : ?raw marche
    // pour le JSON mais vitest stubbe les imports CSS même en ?raw, et
    // import.meta.url est réécrit en http:// sous jsdom → fs est le seul
    // mécanisme fiable pour les deux fichiers.
    const cap = JSON.parse(readFileSync(resolve(process.cwd(), "src-tauri/capabilities/default.json"), "utf8"));
    expect(cap.permissions).toContain("core:window:allow-start-dragging");
  });
});

describe("Hero — toggle cliquable malgré le hero-content en pointer-events:none", () => {
  it("le CSS ré-active pointer-events sur .hero-netmode", () => {
    // .hero-content { pointer-events: none } (hover du graphe de fond) rend
    // ses enfants incliquables ; jsdom n'applique pas les feuilles CSS, donc
    // seul ce test textuel peut verrouiller la régression constatée en réel.
    const heroCss = readFileSync(resolve(process.cwd(), "src/components/Hero.css"), "utf8");
    const netmodeBlock = heroCss.match(/\.hero-netmode\s*\{[^}]*\}/)?.[0] ?? "";
    expect(netmodeBlock).toMatch(/pointer-events:\s*auto/);
  });
});
