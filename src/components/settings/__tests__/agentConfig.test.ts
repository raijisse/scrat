import { describe, it, expect } from "vitest";
import { clientConfigs, mcpUrl } from "../agentConfig";

describe("mcpUrl", () => {
  it("falls back to the origin and appends /mcp", () => {
    expect(mcpUrl("", "https://scrat.ermine-beardie.ts.net")).toBe("https://scrat.ermine-beardie.ts.net/mcp");
  });
  it("prefers the api base and drops a trailing slash", () => {
    expect(mcpUrl("https://x.ts.net/", "https://other")).toBe("https://x.ts.net/mcp");
  });
});

describe("clientConfigs", () => {
  const url = "https://x.ts.net/mcp";
  const configs = clientConfigs(url, "tok");
  it("covers the five clients, each block carrying the url and the token", () => {
    expect(configs.map((c) => c.id)).toEqual(["claude-code", "claude-desktop", "codex", "lm-studio", "goose"]);
    for (const c of configs) {
      expect(c.snippet).toContain(url);
      expect(c.snippet).toContain("tok");
    }
  });
  it("Claude Desktop block is valid JSON", () => {
    const desktop = configs.find((c) => c.id === "claude-desktop")!;
    const json = JSON.parse(desktop.snippet);
    expect(json.mcpServers.scrat.env.SCRAT_AUTH).toBe("Bearer tok");
  });
  it("Goose block is YAML with uri", () => {
    const goose = configs.find((c) => c.id === "goose")!;
    expect(goose.snippet).toContain(`uri: ${url}`);
    expect(goose.snippet).toContain('Authorization: "Bearer tok"');
  });
  it("Codex TOML block has no token line; the env block is exactly SCRAT_TOKEN", () => {
    const codex = configs.find((c) => c.id === "codex")!;
    expect(codex.snippet).not.toContain("SCRAT_TOKEN=");
    expect(codex.snippet).toContain('bearer_token_env_var = "SCRAT_TOKEN"');
    expect(codex.extra).toEqual({ where: "~/.codex/.env", snippet: "SCRAT_TOKEN=tok" });
  });
});
