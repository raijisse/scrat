import { describe, it, expect, vi, beforeEach } from "vitest";
import * as api from "../web-api";

describe("web-api base URL + token configurables", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Réponse minimale satisfaisant handleResponse (status/ok/json) — évite de
    // dépendre du global `Response` (pas garanti sous l'env jsdom).
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      { status: 200, ok: true, json: async () => [] },
    ));
  });

  it("setApiBase préfixe l'URL des requêtes", async () => {
    api.setApiBase("https://mac.tail.ts.net");
    await api.getProfiles();
    expect(fetch).toHaveBeenCalledWith("https://mac.tail.ts.net/api/profiles", expect.anything());
  });

  it("setToken ajoute l'en-tête Authorization Bearer", async () => {
    api.setApiBase("https://mac.tail.ts.net");
    api.setToken("tok123");
    await api.getProfiles();
    const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
    const [, init] = calls[calls.length - 1];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok123");
  });
});
