import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "../AppShell";

vi.mock("../../AppDataContext", () => ({
  useAppData: () => ({
    profiles: [], currentProfile: "", addProfile: () => {}, currency: "EUR",
    accounts: [], entries: [], properties: [], propertyUpdates: [],
    loading: false, reload: () => {}, offlineNoData: false,
  }),
}));
vi.mock("../../utils/reviewReminder", () => ({ useReviewReminder: () => {} }));
vi.mock("../SearchPalette", () => ({ SearchPalette: () => null }));
vi.mock("../OfflineBanner", () => ({ OfflineBanner: () => null }));

describe("AppShell — bande de drag Overlay", () => {
  it("rend la bande data-tauri-drag-region (seule poignée de la fenêtre macOS)", () => {
    // Régression « fenêtre indéplaçable » : en titleBarStyle Overlay, la bande
    // du haut n'est que du padding (pas d'en-tête sur le bureau).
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

describe("Hero — toggle Brut/Net* cliquable", () => {
  it("aucun pointer-events:none sur .hero-content (rendrait le toggle inerte)", () => {
    // Historique : le graphe était une couche absolue SOUS le texte, et
    // .hero-content portait pointer-events:none pour laisser passer les hovers
    // vers lui — ce qui rendait le toggle Brut/Net* incliquable en réel (bug
    // invisible en jsdom, qui n'applique pas les feuilles CSS). On compensait
    // par un pointer-events:auto sur .hero-netmode.
    // Le graphe occupe désormais sa propre piste de grille : plus rien n'est
    // sous le texte, donc ni le hack ni son contre-hack n'ont lieu d'être.
    // Ce test verrouille la CAUSE — si quelqu'un remet le graphe en fond, il
    // casse ici plutôt qu'en production.
    const heroCss = readFileSync(resolve(process.cwd(), "src/components/Hero.css"), "utf8");
    const blocks = [...heroCss.matchAll(/\.hero-content\s*\{[^}]*\}/g)].map((m) => m[0]);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block).not.toMatch(/pointer-events:\s*none/);
    }
  });
});
