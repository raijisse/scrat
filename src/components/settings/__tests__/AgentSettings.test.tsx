import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { ImportRecord, ShareLink } from "../../../types";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reloadMock = vi.fn().mockResolvedValue({ accounts: [], projection: null });
const appData = {
  currentProfile: "camille",
  accounts: [{ id: "a1", label: "PEA Boursorama" }],
  profiles: [{ id: "camille", name: "Camille", color: "#000" }],
  households: [] as { id: string; label: string }[],
  reload: reloadMock,
};
vi.mock("../../../AppDataContext", () => ({ useAppData: () => appData }));
let members: { id: string; name: string }[] = [];
vi.mock("../../../ScopeContext", () => ({ useScope: () => ({ members }) }));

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
  members = [];
  shares = [];
  appData.households = [];
  reloadMock.mockClear();
  imports = [rec("i1"), rec("i2", { undone_at: "2026-12-03T00:00:00Z" })];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "list_shares") return shares;
    if (cmd === "create_share") {
      const c: ShareLink = { ...AGENT, token: "t-new", label: String(args?.label), kind: args?.kind as "agent" };
      shares = [c];
      return c;
    }
    if (cmd === "revoke_share") {
      shares = shares.filter((s) => s.id !== args?.id);
      return null;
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

  it("Annuler calls undo_import then reloads the list and the app data", async () => {
    render(<AgentSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("undo_import", { id: "i1", profileId: "camille" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Annuler" })).toBeNull());
    expect(invokeMock.mock.calls.filter((c) => c[0] === "list_imports").length).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
  });

  it("lists every agent token, profile or household, each revoking its own id", async () => {
    appData.households = [{ id: "f", label: "Camille & Sam" }];
    const HOUSEHOLD: ShareLink = { ...AGENT, id: "ag2", token: "t-2", profile_id: null, household_id: "f", created_at: "2026-12-05T00:00:00Z" };
    shares = [AGENT, HOUSEHOLD, READ];
    render(<AgentSettings />);
    const rows = await screen.findAllByTestId(/^agent-token-/);
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["agent-token-ag2", "agent-token-ag"]);
    expect(rows[0].textContent).toContain("Foyer Camille & Sam");
    expect(rows[0].textContent).toContain("05/12/2026");
    expect(rows[1].textContent).toContain("Camille");
    expect(screen.queryByRole("button", { name: /Créer le jeton/ })).toBeNull();
    for (const id of ["ag2", "ag"]) {
      const row = screen.getByTestId(`agent-token-${id}`);
      fireEvent.click(within(row).getByRole("button", { name: "Révoquer" }));
      fireEvent.click(within(row).getByRole("button", { name: "Révoquer maintenant" }));
      await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("revoke_share", { id }));
      await waitFor(() => expect(screen.queryByTestId(`agent-token-${id}`)).toBeNull());
    }
    expect(invokeMock.mock.calls.filter((c) => c[0] === "revoke_share")).toHaveLength(2);
    expect(await screen.findByRole("button", { name: /Créer le jeton/ })).toBeTruthy();
  });

  it("Enter while locked does not submit twice", async () => {
    let release: () => void = () => {};
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "list_shares") return shares;
      if (cmd === "list_imports") return [];
      if (cmd === "create_share") {
        await new Promise<void>((r) => { release = r; });
        const c: ShareLink = { ...AGENT, token: "t-new", kind: args?.kind as "agent" };
        shares = [c];
        return c;
      }
      return null;
    });
    render(<AgentSettings />);
    const form = (await screen.findByRole("button", { name: /Créer le jeton/ })).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(invokeMock.mock.calls.filter((c) => c[0] === "create_share")).toHaveLength(1);
    release();
    expect(await screen.findAllByText(/t-new/)).not.toHaveLength(0);
    expect(invokeMock.mock.calls.filter((c) => c[0] === "create_share")).toHaveLength(1);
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

  it("a failed undo is shown in the imports card, not the Brancher card", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_shares") return [];
      if (cmd === "list_imports") return imports;
      if (cmd === "undo_import") throw new Error("Refus.");
      return null;
    });
    render(<AgentSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Annuler" }));
    const alert = await screen.findByRole("alert");
    expect(alert.closest("section")?.getAttribute("aria-labelledby")).toBe("agent-imports-title");
  });

  it("household view: lists each member's imports, newest first, names the owner, undoes on their profile", async () => {
    members = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
    appData.profiles = [{ id: "camille", name: "Camille", color: "#000" }, { id: "sam", name: "Sam", color: "#000" }];
    const byProfile: Record<string, ImportRecord[]> = {
      camille: [rec("c1", { created_at: "2026-12-02T10:00:00Z" })],
      sam: [rec("s1", { created_at: "2026-12-05T10:00:00Z" })],
    };
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "list_shares") return [];
      if (cmd === "list_imports") return byProfile[String(args?.profileId)] ?? [];
      return null;
    });
    render(<AgentSettings />);
    const rows = await screen.findAllByTestId(/^import-row-/);
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["import-row-s1", "import-row-c1"]);
    expect(rows[0].textContent).toContain("Sam");
    expect(rows[1].textContent).toContain("Camille");
    fireEvent.click(rows[0].querySelector("button")!);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("undo_import", { id: "s1", profileId: "sam" }));
    appData.profiles = [{ id: "camille", name: "Camille", color: "#000" }];
  });

  it("household view: one member's list failing still shows the others' imports and the error in the imports card", async () => {
    members = [{ id: "camille", name: "Camille" }, { id: "sam", name: "Sam" }];
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "list_shares") return [];
      if (cmd === "list_imports") {
        if (args?.profileId === "sam") throw new Error("Sam indisponible.");
        return [rec("c1")];
      }
      return null;
    });
    render(<AgentSettings />);
    expect(await screen.findByTestId("import-row-c1")).toBeTruthy();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Sam indisponible.");
    expect(alert.closest("section")?.getAttribute("aria-labelledby")).toBe("agent-imports-title");
  });

  it("client tabs wrap instead of overflowing", async () => {
    render(<AgentSettings />);
    fireEvent.click(await screen.findByRole("button", { name: /Créer le jeton/ }));
    const tablist = await screen.findByRole("tablist", { name: "Client" });
    expect(tablist.className).toContain("agent-tabs");
    expect(screen.getAllByRole("tab")).toHaveLength(5);
  });

  it("Codex shows the .env line as its own block with its own copy button", async () => {
    render(<AgentSettings />);
    fireEvent.click(await screen.findByRole("button", { name: /Créer le jeton/ }));
    fireEvent.click(await screen.findByRole("tab", { name: /Codex/ }));
    expect(screen.getByTestId("agent-snippet").textContent).not.toContain("SCRAT_TOKEN=");
    expect(screen.getByTestId("agent-snippet-extra").textContent).toBe("SCRAT_TOKEN=t-new");
    expect(screen.getAllByRole("button", { name: "Copier" })).toHaveLength(2);
  });

  it("ShareSettings does not list an agent token", async () => {
    shares = [AGENT, READ];
    render(<ShareSettings />);
    expect(await screen.findByTestId("share-row-rd")).toBeTruthy();
    expect(screen.queryByTestId("share-row-ag")).toBeNull();
  });
});
