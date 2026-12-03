import { describe, it, expect, vi, beforeEach } from "vitest";

const send = vi.fn();
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: async () => true,
  requestPermission: async () => "granted",
  sendNotification: (...a: unknown[]) => send(...a),
}));
import { notifyHits } from "../priceAlertNotifier";

beforeEach(() => {
  localStorage.clear();
  send.mockReset();
});

describe("notification Mac des alertes de prix", () => {
  const hit = { key: "price-alert:camille:TTE.PA#below55", title: "TotalEnergies sous 55,00 €", body: "54,62 €" };

  it("notifies a hit alert once a day, on the Mac app only", async () => {
    await notifyHits([hit], new Date("2026-12-03T10:00:00"), false);
    expect(send).not.toHaveBeenCalled();
    await notifyHits([hit], new Date("2026-12-03T10:00:00"), true);
    await notifyHits([hit], new Date("2026-12-03T18:00:00"), true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ title: "TotalEnergies sous 55,00 €", body: "54,62 €" });
    await notifyHits([hit], new Date("2026-12-04T09:00:00"), true);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
