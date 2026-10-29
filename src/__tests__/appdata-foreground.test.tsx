import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act } from "@testing-library/react";

vi.mock("../platform", () => ({ isTauri: true, isIOS: true }));
const invoke = vi.fn();
vi.mock("../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { AppDataProvider } from "../AppDataContext";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "get_profiles") return Promise.resolve([{ id: "regis", name: "Régis", color: "#fff" }]);
    if (cmd === "get_current_profile") return Promise.resolve("regis");
    if (cmd === "get_all_data") return Promise.resolve({ accounts: [], entries: [], projection: null, snapshots: [], properties: [], net_worth: null, ultimate_target: null, currency: "EUR" });
    return Promise.resolve(null);
  });
});

describe("AppDataProvider — robustesse offline (iOS)", () => {
  it("recharge get_profiles quand l'app revient au premier plan", async () => {
    await act(async () => { render(<AppDataProvider><div /></AppDataProvider>); });
    const initialProfiles = invoke.mock.calls.filter((c) => c[0] === "get_profiles").length;
    expect(initialProfiles).toBeGreaterThanOrEqual(1);
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const afterProfiles = invoke.mock.calls.filter((c) => c[0] === "get_profiles").length;
    expect(afterProfiles).toBeGreaterThan(initialProfiles);
  });

  it("démarrage à froid : get_profiles qui rejette n'empêche PAS get_all_data (repli cache)", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "get_profiles") return Promise.reject(new TypeError("Load failed"));
      if (cmd === "get_current_profile") return Promise.resolve("regis");
      if (cmd === "get_all_data") return Promise.resolve({ accounts: [], entries: [], projection: null, snapshots: [], properties: [], net_worth: null, ultimate_target: null, currency: "EUR" });
      return Promise.resolve(null);
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => { render(<AppDataProvider><div /></AppDataProvider>); });
    expect(invoke.mock.calls.some((c) => c[0] === "get_all_data")).toBe(true);
    expect(errorSpy).toHaveBeenCalledWith("[scrat] profils indisponibles (offline ?)", expect.any(TypeError));
    errorSpy.mockRestore();
  });
});
