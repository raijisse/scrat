import { describe, it, expect, vi } from "vitest";
import { createWebApiInvoke } from "../web-invoke";

function fakeApi() {
  return {
    getProfiles: vi.fn().mockResolvedValue([{ id: "regis" }]),
    getAllData: vi.fn().mockResolvedValue({ accounts: [] }),
    addEntry: vi.fn().mockResolvedValue({ id: "e1" }),
  } as any;
}

describe("createWebApiInvoke", () => {
  it("route get_profiles → api.getProfiles", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("get_profiles");
    expect(api.getProfiles).toHaveBeenCalled();
  });

  it("get/set_current_profile gère l'état local et expose currentProfile()", async () => {
    const api = fakeApi();
    const { invoke, currentProfile } = createWebApiInvoke(api);
    expect(await invoke("get_current_profile")).toBe("regis"); // défaut
    await invoke("set_current_profile", { profileId: "eva" });
    expect(currentProfile()).toBe("eva");
    expect(await invoke("get_current_profile")).toBe("eva");
  });

  it("route get_all_data avec le profil courant", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("set_current_profile", { profileId: "eva" });
    await invoke("get_all_data");
    expect(api.getAllData).toHaveBeenCalledWith("eva");
  });

  it("route une écriture (add_entry) avec ses args", async () => {
    const api = fakeApi();
    const { invoke } = createWebApiInvoke(api);
    await invoke("add_entry", { accountId: "pea", date: "2026-01-01", contribution: 10, balance: 100 });
    expect(api.addEntry).toHaveBeenCalledWith("regis", "pea", "2026-01-01", 10, 100);
  });
});
