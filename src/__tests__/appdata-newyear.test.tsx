import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";

vi.mock("../platform", () => ({ isTauri: true, isIOS: false }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const invoke = vi.fn<(cmd: string, args?: any) => Promise<any>>();
vi.mock("../invoke-adapter", () => ({ invoke: (...a: unknown[]) => (invoke as any)(...a) }));

import { AppDataProvider, useAppData } from "../AppDataContext";

const THIS_YEAR = new Date().getFullYear();
const PREV_YEAR = THIS_YEAR - 1;

const seededAccount = {
  id: "livret-a", label: "Livret A", initial_balance: 0, target: 1000,
  color: "#fff", target_history: {}, envelope_type: "livret_a",
};

function makeData(overrides: Record<string, unknown>) {
  return {
    accounts: [seededAccount], entries: [], history: [], projection: null, snapshots: [],
    properties: [], net_worth: null, ultimate_target: null, currency: "EUR",
    ...overrides,
  };
}

/** Test-only consumer exposing showNewYear so it can be asserted through the DOM. */
function Probe() {
  const { showNewYear } = useAppData();
  return <div data-testid="show-new-year">{String(showNewYear)}</div>;
}

beforeEach(() => {
  invoke.mockReset();
});

function mockGetAllData(data: ReturnType<typeof makeData>) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "get_profiles") return Promise.resolve([{ id: "regis", name: "Régis", color: "#7c3aed" }]);
    if (cmd === "get_current_profile") return Promise.resolve("regis");
    if (cmd === "get_all_data") return Promise.resolve(data);
    return Promise.resolve(null);
  });
}

describe("AppDataProvider — showNewYear", () => {
  it("is false for a fresh profile (no entries/history before this year), even without prevYear targets", async () => {
    mockGetAllData(makeData({}));
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(screen.getByTestId("show-new-year").textContent).toBe("false");
  });

  it("is true for a profile with prior-year entries lacking prevYear targets", async () => {
    mockGetAllData(makeData({
      entries: [{ id: "e1", account_id: "livret-a", date: `${PREV_YEAR}-06-01`, contribution: 100, balance: 100 }],
    }));
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(screen.getByTestId("show-new-year").textContent).toBe("true");
  });

  it("is true for a profile with prior-year history lacking prevYear targets", async () => {
    mockGetAllData(makeData({
      history: [{ date: `${PREV_YEAR}-06-01`, total: 1000 }],
    }));
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(screen.getByTestId("show-new-year").textContent).toBe("true");
  });

  it("is false when prior-year activity exists but prevYear targets are already archived", async () => {
    mockGetAllData(makeData({
      entries: [{ id: "e1", account_id: "livret-a", date: `${PREV_YEAR}-06-01`, contribution: 100, balance: 100 }],
      accounts: [{ ...seededAccount, target_history: { [PREV_YEAR]: 900 } }],
    }));
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(screen.getByTestId("show-new-year").textContent).toBe("false");
  });

  it("is false when activity only exists within the current year (no real rollover yet)", async () => {
    mockGetAllData(makeData({
      entries: [{ id: "e1", account_id: "livret-a", date: `${THIS_YEAR}-01-15`, contribution: 100, balance: 100 }],
    }));
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    expect(screen.getByTestId("show-new-year").textContent).toBe("false");
  });
});
