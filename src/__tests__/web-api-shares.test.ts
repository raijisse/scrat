import { describe, it, expect, vi, beforeEach } from "vitest";
import * as api from "../web-api";
import { createWebApiInvoke } from "../web-invoke";

/** Câblage des liens de partage et de whoami sur toutes les couches :
 *  commande → web-invoke → web-api → route du serveur (web_server.rs). */
describe("partage : web-invoke → web-api → /api/shares, /api/whoami", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    api.setApiBase("");
    api.setToken("owner");
  });

  const calls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;

  it("whoami → GET /api/whoami", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({ owner: true }) }));
    const { invoke } = createWebApiInvoke(api);
    await expect(invoke("whoami")).resolves.toEqual({ owner: true });
    expect(calls()[0][0]).toBe("/api/whoami");
  });

  it("create_share → POST /api/shares avec sa cible et son expiration", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({ id: "s1" }) }));
    const { invoke } = createWebApiInvoke(api);
    await invoke("create_share", { label: "Parents", profileId: "eva", expiresAt: "2026-12-31T23:59:59Z" });
    const [url, init] = calls()[0];
    expect(url).toBe("/api/shares");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      label: "Parents", profile_id: "eva", household_id: null, expires_at: "2026-12-31T23:59:59Z",
    });
  });

  it("list_shares → GET /api/shares", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => [] }));
    const { invoke } = createWebApiInvoke(api);
    await expect(invoke("list_shares")).resolves.toEqual([]);
    expect(calls()[0][0]).toBe("/api/shares");
  });

  it("revoke_share → DELETE /api/shares/:id ; 204 sans corps = true", async () => {
    const json = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 204, ok: true, json }));
    const { invoke } = createWebApiInvoke(api);
    await expect(invoke("revoke_share", { id: "s 1" })).resolves.toBe(true);
    const [url, init] = calls()[0];
    expect(url).toBe("/api/shares/s%201");
    expect(init.method).toBe("DELETE");
    expect(json).not.toHaveBeenCalled();
  });
});
