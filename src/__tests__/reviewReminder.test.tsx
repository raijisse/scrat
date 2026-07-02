import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isReminderThrottled,
  recordReminderSent,
  maybeNotify,
  REMINDER_THROTTLE_DAYS,
} from "../utils/reviewReminder";

const grantedMock = vi.fn();
const requestMock = vi.fn();
const sendMock = vi.fn();
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: (...a: unknown[]) => grantedMock(...a),
  requestPermission: (...a: unknown[]) => requestMock(...a),
  sendNotification: (...a: unknown[]) => sendMock(...a),
}));

const NOW = new Date(2026, 6, 2); // 2 juillet 2026

function isoDaysAgo(days: number): string {
  const d = new Date(NOW);
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Un compte manuel dont la dernière saisie est très ancienne → stale.
const staleData = {
  accounts: [{ id: "a", label: "A", initial_balance: 0, target: 0, color: "#000", target_history: {}, envelope_type: "livret_a" }],
  entries: [{ id: "e", account_id: "a", date: "2000-01-01", contribution: 0, balance: 0 }],
  allPositions: [],
} as any;

beforeEach(() => {
  localStorage.clear();
  grantedMock.mockReset().mockResolvedValue(true);
  requestMock.mockReset().mockResolvedValue("granted");
  sendMock.mockReset();
});

describe("throttle helpers", () => {
  it("is not throttled when never sent", () => {
    expect(isReminderThrottled(NOW)).toBe(false);
  });
  it("is throttled within the window", () => {
    recordReminderSent(NOW);
    expect(isReminderThrottled(NOW)).toBe(true);
    expect(isReminderThrottled(new Date(2026, 6, 2 + (REMINDER_THROTTLE_DAYS - 1)))).toBe(true);
  });
  it("is not throttled after the window", () => {
    localStorage.setItem("scrat-review-notified", isoDaysAgo(REMINDER_THROTTLE_DAYS));
    expect(isReminderThrottled(NOW)).toBe(false);
  });
});

describe("maybeNotify", () => {
  it("notifies when stale, not throttled, desktop, permission granted", async () => {
    await maybeNotify(staleData, NOW, true);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0]).toMatchObject({ title: "Scrat", body: expect.stringContaining("Tu n'as pas fait le point depuis") });
    expect(localStorage.getItem("scrat-review-notified")).not.toBeNull();
  });
  it("does nothing when not stale", async () => {
    const fresh = { ...staleData, entries: [{ id: "e", account_id: "a", date: isoDaysAgo(1), contribution: 0, balance: 0 }] } as any;
    await maybeNotify(fresh, NOW, true);
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("does nothing when throttled", async () => {
    recordReminderSent(NOW);
    await maybeNotify(staleData, NOW, true);
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("does nothing when not desktop", async () => {
    await maybeNotify(staleData, NOW, false);
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("does nothing when permission denied", async () => {
    grantedMock.mockResolvedValue(false);
    requestMock.mockResolvedValue("denied");
    await maybeNotify(staleData, NOW, true);
    expect(sendMock).not.toHaveBeenCalled();
  });
});
