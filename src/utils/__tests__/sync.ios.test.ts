import { describe, it, expect, vi } from "vitest";

// iOS thin-client : la sync multi-maître est neutralisée.
vi.mock("../../platform", () => ({ isTauri: true, isIOS: true }));
const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { syncNow } from "../sync";

describe("syncNow sur iOS", () => {
  it("no-op : ne déclenche JAMAIS le sync_now Rust", async () => {
    const res = await syncNow({ url: "https://mac.tail.ts.net", token: "t" });
    expect(res).toEqual({ ok: true, changed: false, message: "" });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
