export interface ClientConfig {
  id: "claude-code" | "claude-desktop" | "codex" | "lm-studio" | "goose";
  label: string;
  where?: string;
  snippet: string;
  /** Second block, copied on its own (another file). */
  extra?: { where: string; snippet: string };
}

/** `apiBase || origin`, without a trailing slash, plus `/mcp`. */
export function mcpUrl(apiBase: string, origin: string): string {
  return `${(apiBase || origin).replace(/\/+$/, "")}/mcp`;
}

/** Copy-paste setup block of each supported MCP client. */
export function clientConfigs(url: string, token: string): ClientConfig[] {
  const desktop = {
    mcpServers: {
      scrat: {
        command: "npx",
        args: ["-y", "mcp-remote", url, "--header", "Authorization:${SCRAT_AUTH}"],
        env: { SCRAT_AUTH: `Bearer ${token}` },
      },
    },
  };
  const lmStudio = { mcpServers: { scrat: { url, headers: { Authorization: `Bearer ${token}` } } } };
  return [
    {
      id: "claude-code",
      label: "Claude Code",
      where: "Terminal",
      snippet: `claude mcp add --transport http scrat ${url} --header "Authorization: Bearer ${token}"`,
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      where: "claude_desktop_config.json (Réglages › Développeur)",
      snippet: JSON.stringify(desktop, null, 2),
    },
    {
      id: "codex",
      label: "ChatGPT / Codex",
      where: "~/.codex/config.toml",
      snippet: `[mcp_servers.scrat]\nurl = "${url}"\nbearer_token_env_var = "SCRAT_TOKEN"`,
      extra: { where: "~/.codex/.env", snippet: `SCRAT_TOKEN=${token}` },
    },
    {
      id: "lm-studio",
      label: "LM Studio",
      where: "~/.lmstudio/mcp.json",
      snippet: JSON.stringify(lmStudio, null, 2),
    },
    {
      id: "goose",
      label: "Goose (Ollama)",
      where: "~/.config/goose/config.yaml",
      snippet: [
        "extensions:",
        "  scrat:",
        "    type: streamable_http",
        "    name: scrat",
        "    enabled: true",
        `    uri: ${url}`,
        "    headers:",
        `      Authorization: "Bearer ${token}"`,
        "    timeout: 300",
      ].join("\n"),
    },
  ];
}
