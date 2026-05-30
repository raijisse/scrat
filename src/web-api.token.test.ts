import { describe, it, expect } from "vitest";
import { resolveToken, apiBase } from "./web-api";

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() { return m.size; },
  } as Storage;
}

describe("resolveToken", () => {
  it("prefers the URL token and stores it", () => {
    const store = fakeStorage();
    const { token, stripUrl } = resolveToken("?token=abc123", store);
    expect(token).toBe("abc123");
    expect(store.getItem("scrat_token")).toBe("abc123");
    expect(stripUrl).toBe(true);
  });

  it("falls back to stored token and does not request URL stripping", () => {
    const store = fakeStorage({ scrat_token: "saved" });
    const { token, stripUrl } = resolveToken("", store);
    expect(token).toBe("saved");
    expect(stripUrl).toBe(false);
  });

  it("returns empty token when none present", () => {
    const { token } = resolveToken("", fakeStorage());
    expect(token).toBe("");
  });

  it("URL token overwrites an existing stored token", () => {
    const store = fakeStorage({ scrat_token: "old" });
    const { token, stripUrl } = resolveToken("?token=new123", store);
    expect(token).toBe("new123");
    expect(store.getItem("scrat_token")).toBe("new123");
    expect(stripUrl).toBe(true);
  });
});

describe("apiBase", () => {
  it("returns the configured remote URL", () => {
    expect(apiBase({ VITE_SCRAT_REMOTE_URL: "https://mac.tailXXXX.ts.net" })).toBe("https://mac.tailXXXX.ts.net");
  });
  it("is empty (same-origin) when no remote URL configured", () => {
    expect(apiBase({})).toBe("");
  });
});
