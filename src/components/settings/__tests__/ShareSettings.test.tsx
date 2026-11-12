import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ShareLink } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const appData = {
  profiles: [{ id: "camille", name: "Camille", color: "#000" }, { id: "sam", name: "Sam", color: "#000" }],
  households: [{ id: "f", label: "Camille & Sam", parts: 2, declarants: [] }],
};
vi.mock("../../../AppDataContext", () => ({ useAppData: () => appData }));

import { ShareSettings } from "../ShareSettings";

const LEGACY: ShareLink = { id: "old", token: "t-old", label: "Marie", created_at: "2026-06-01T00:00:00Z" };
const SAM: ShareLink = { id: "s1", token: "t-sam", label: "Parents", created_at: "2026-11-01T00:00:00Z", profile_id: "sam" };

let shares: ShareLink[] = [];
const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  shares = [LEGACY, SAM];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "list_shares") return shares;
    if (cmd === "create_share") {
      const created: ShareLink = { id: "new", token: "t-new", label: String(args?.label), created_at: "2026-11-12T00:00:00Z", profile_id: "camille" };
      shares = [...shares, created];
      return created;
    }
    if (cmd === "revoke_share") {
      shares = shares.filter((s) => s.id !== args?.id);
      return true;
    }
    return null;
  });
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("Réglages › Partage", () => {
  it("liste les liens : cible, expiration, et signale ceux qui ouvrent tous les profils", async () => {
    render(<ShareSettings />);
    const sam = await screen.findByTestId("share-row-s1");
    expect(sam.textContent).toContain("Sam · sans expiration");
    expect(sam.textContent).not.toContain("à recréer");
    const legacy = screen.getByTestId("share-row-old");
    expect(legacy.textContent).toContain("Tous les profils");
    expect(legacy.textContent).toContain("accès à tous les profils — à recréer");
  });

  it("crée un lien limité à un profil, puis le copie", async () => {
    render(<ShareSettings />);
    await screen.findByTestId("share-row-s1");
    fireEvent.click(screen.getByRole("button", { name: "Nouveau lien" }));
    fireEvent.change(screen.getByLabelText("Nom"), { target: { value: "Conseiller" } });
    fireEvent.change(screen.getByLabelText("Accès"), { target: { value: "h:f" } });
    fireEvent.change(screen.getByLabelText("Expire"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Créer et copier" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?token=t-new`));
    const call = invokeMock.mock.calls.find(([c]) => c === "create_share")!;
    expect(call[1]).toMatchObject({ label: "Conseiller", householdId: "f" });
    expect(call[1].profileId).toBeUndefined();
    expect(typeof call[1].expiresAt).toBe("string");
  });

  it("copie le lien d'une ligne", async () => {
    render(<ShareSettings />);
    const row = await screen.findByTestId("share-row-s1");
    fireEvent.click(within(row).getByRole("button", { name: "Copier le lien" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?token=t-sam`));
    expect(within(row).getByRole("button", { name: "Copié" })).toBeTruthy();
  });

  it("révoque après confirmation", async () => {
    render(<ShareSettings />);
    const row = await screen.findByTestId("share-row-old");
    fireEvent.click(within(row).getByRole("button", { name: "Révoquer" }));
    fireEvent.click(within(row).getByRole("button", { name: "Révoquer le lien" }));
    await waitFor(() => expect(screen.queryByTestId("share-row-old")).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith("revoke_share", { id: "old" });
  });
});
