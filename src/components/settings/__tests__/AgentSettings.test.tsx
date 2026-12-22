import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ImportRecord, ShareLink } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const appData = {
  currentProfile: "camille",
  accounts: [{ id: "a1", label: "PEA Boursorama" }],
  profiles: [{ id: "camille", name: "Camille", color: "#000" }],
  households: [],
};
vi.mock("../../../AppDataContext", () => ({ useAppData: () => appData }));

import { AgentSettings } from "../AgentSettings";
import { ShareSettings } from "../ShareSettings";

const AGENT: ShareLink = { id: "ag", token: "t-agent", label: "Agent", created_at: "2026-12-01T00:00:00Z", profile_id: "camille", kind: "agent" };
const READ: ShareLink = { id: "rd", token: "t-read", label: "Parents", created_at: "2026-12-01T00:00:00Z", profile_id: "camille" };
const rec = (id: string, over: Partial<ImportRecord> = {}): ImportRecord => ({
  id, account_id: "a1", source: "releve.pdf", period_from: "2026-11-01", period_to: "2026-11-30", key: "k" + id,
  created_at: "2026-12-02T10:00:00Z", added: ["x", "y"], corrected: [{ operation_id: "o" }], confirmed: [], summary: "", ...over,
});

let shares: ShareLink[] = [];
let imports: ImportRecord[] = [];
beforeEach(() => {
  shares = [];
  imports = [rec("i1"), rec("i2", { undone_at: "2026-12-03T00:00:00Z" })];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "list_shares") return shares;
    if (cmd === "create_share") {
      const c: ShareLink = { ...AGENT, token: "t-new", label: String(args?.label), kind: args?.kind as "agent" };
      shares = [c];
      return c;
    }
    if (cmd === "list_imports") return imports;
    if (cmd === "undo_import") {
      imports = imports.map((r) => (r.id === args?.id ? { ...r, undone_at: "2026-12-04T00:00:00Z" } : r));
      return imports[0];
    }
    return null;
  });
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
});

describe("Réglages › Agent IA", () => {
  it("creating a token calls create_share with kind agent", async () => {
    render(<AgentSettings />);
    fireEvent.click(await screen.findByRole("button", { name: /Créer le jeton/ }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("create_share", expect.objectContaining({ kind: "agent", profileId: "camille" })),
    );
    expect(await screen.findAllByText(/t-new/)).not.toHaveLength(0);
  });

  it("shows one Annuler button per non-undone import; the undone one is greyed", async () => {
    render(<AgentSettings />);
    const rows = await screen.findAllByTestId(/^import-row-/);
    expect(rows).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Annuler" })).toHaveLength(1);
    expect(screen.getByTestId("import-row-i2").className).toContain("is-undone");
    expect(rows[0].textContent).toContain("02/12/2026");
    expect(rows[0].textContent).toContain("PEA Boursorama");
    expect(rows[0].textContent).toContain("3 opérations");
  });

  it("Annuler calls undo_import then reloads the list", async () => {
    render(<AgentSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("undo_import", { id: "i1" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Annuler" })).toBeNull());
    expect(invokeMock.mock.calls.filter((c) => c[0] === "list_imports").length).toBeGreaterThanOrEqual(2);
  });

  it("shows the refusal message of a failed undo", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_shares") return [];
      if (cmd === "list_imports") return imports;
      if (cmd === "undo_import") throw new Error("Annuler d'abord l'import du 30/11/2026.");
      return null;
    });
    render(<AgentSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Annuler" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Annuler d'abord l'import du 30/11/2026.");
  });

  it("ShareSettings does not list an agent token", async () => {
    shares = [AGENT, READ];
    render(<ShareSettings />);
    expect(await screen.findByTestId("share-row-rd")).toBeTruthy();
    expect(screen.queryByTestId("share-row-ag")).toBeNull();
  });
});
