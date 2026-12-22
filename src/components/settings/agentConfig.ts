export interface ClientConfig {
  id: "claude-code" | "claude-desktop" | "codex" | "lm-studio" | "goose";
  label: string;
  where?: string;
  snippet: string;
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
      snippet: `claude mcp add --transport http scrat ${url} --header "Authorization: Bearer ${token}"`,
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      where: "claude_desktop_config.json",
      snippet: JSON.stringify(desktop, null, 2),
    },
    {
      id: "codex",
      label: "ChatGPT / Codex",
      where: "~/.codex/config.toml",
      snippet: `[mcp_servers.scrat]\nurl = "${url}"\nbearer_token_env_var = "SCRAT_TOKEN"\n\n# shell\nexport SCRAT_TOKEN=${token}`,
    },
    {
      id: "lm-studio",
      label: "LM Studio",
      where: "mcp.json",
      snippet: JSON.stringify(lmStudio, null, 2),
    },
    {
      id: "goose",
      label: "Goose (Ollama)",
      where: "Extension distante, Streamable HTTP",
      snippet: `URL : ${url}\nEn-tête : Authorization: Bearer ${token}`,
    },
  ];
}
