import { describe, it, expect, beforeEach, vi } from "vitest";
import { getOffline, setOffline, subscribeOffline } from "../offline";

beforeEach(() => setOffline(false));

describe("offline store", () => {
  it("getOffline reflète setOffline", () => {
    expect(getOffline()).toBe(false);
    setOffline(true);
    expect(getOffline()).toBe(true);
  });

  it("notifie les abonnés uniquement au changement de valeur", () => {
    const cb = vi.fn();
    const unsub = subscribeOffline(cb);
    setOffline(true);          // false → true : notifie
    setOffline(true);          // true → true : pas de notif
    setOffline(false);         // true → false : notifie
    expect(cb).toHaveBeenCalledTimes(2);
    unsub();
    setOffline(true);          // désabonné : pas de notif
    expect(cb).toHaveBeenCalledTimes(2);
  });
});
