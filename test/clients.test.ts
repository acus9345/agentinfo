import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collect } from "../src/collect.js";
import { toMarkdown } from "../src/report.js";
import { write } from "./fixture.js";

describe("other clients", () => {
  it("OpenCode (jsonc), Windsurf, Copilot, Qwen, Cursor hooks, CLAUDE_CONFIG_DIR, v1 plugins", async () => {
    const base = mkdtempSync(join(tmpdir(), "agentinfo-c-"));
    const home = join(base, "h");
    const cwd = join(base, "p");
    const alt = join(base, "alt-claude");
    write(home, {
      ".config/opencode/opencode.jsonc": `{ /* c */ "model": "anthropic/claude-sonnet-4", "mcp": { "fs": { "type": "local", "command": ["npx", "fs-mcp"], "enabled": false }, } }`,
      ".codeium/windsurf/mcp_config.json": JSON.stringify({ mcpServers: { w: { serverUrl: "https://w.example/mcp" } } }),
      ".copilot/mcp-config.json": JSON.stringify({ mcpServers: { gh: { type: "local", command: "gh-mcp", tools: ["*"] } } }),
      ".qwen/settings.json": JSON.stringify({ mcpServers: { q: { command: "q" } }, hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "q-hook" }] }] } }),
      ".cursor/hooks.json": JSON.stringify({ version: 1, hooks: { beforeShellExecution: [{ command: "./audit.sh" }] } }),
    });
    write(alt, {
      "settings.json": JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } }),
      "plugins/installed_plugins.json": JSON.stringify({ version: 1, plugins: { "p@m": { version: "0.1.0" } } }),
    });
    write(cwd, { "opencode.json": JSON.stringify({ mcp: { r: { type: "remote", url: "https://r.example/mcp" } } }) });
    const r = await collect({ home, cwd, env: { PATH: "", CLAUDE_CONFIG_DIR: alt }, platform: "linux", versions: false });
    expect(r.mcp.map((m) => `${m.client}:${m.scope}:${m.name}:${m.transport}${m.disabled ? ":off" : ""}`).sort()).toEqual([
      "Copilot CLI:user:gh:stdio", "OpenCode:project:r:http", "OpenCode:user:fs:stdio:off", "Qwen Code:user:q:stdio", "Windsurf:user:w:http",
    ]);
    expect(r.hooks.map((h) => `${h.client}:${h.event}:${h.command}`).sort()).toEqual(["Claude Code:Stop:say done", "Cursor:beforeShellExecution:./audit.sh", "Qwen Code:PreToolUse:q-hook"]);
    expect(r.plugins).toEqual([{ client: "Claude Code", name: "p", marketplace: "m", version: "0.1.0", scope: "user" }]);
    expect(r.settings.find((s) => s.client === "OpenCode")?.model).toBe("anthropic/claude-sonnet-4");
    expect(toMarkdown(r, { home, cwd })).not.toContain(base);
  });
});

describe("aliases", () => {
  it("CODEX_HOME / CLAUDE_CONFIG_DIR shown as $VAR, never in JSON", async () => {
    const base = mkdtempSync(join(tmpdir(), "agentinfo-a-"));
    const ch = join(base, "codex-home");
    write(ch, { "config.toml": '[mcp_servers.x]\ncommand = "x"\n' });
    const r = await collect({ home: join(base, "h"), cwd: join(base, "p"), env: { PATH: "", CODEX_HOME: ch }, platform: "linux", versions: false });
    const md = toMarkdown(r, {});
    expect(md).toMatch(/`\$CODEX_HOME\/config\.toml`/);
    expect(md).not.toContain(ch);
    const { toJson } = await import("../src/report.js");
    expect(JSON.stringify(toJson(r))).not.toContain(ch);
  });
});

describe("config files", () => {
  const setup = (files: Record<string, string>) => {
    const base = mkdtempSync(join(tmpdir(), "agentinfo-f-"));
    write(base, files);
    return (cwd: string) => collect({ home: join(base, "h"), cwd: join(base, cwd), env: { PATH: "" }, platform: "linux", versions: false });
  };
  it("never quotes a secret from a file that fails to parse", async () => {
    const r = await setup({
      "h/.gemini/settings.json": '{"mcpServers":{"a":{"env":{"FOO": s3cr3t}}}}',
      "h/.codex/config.toml": "[mcp_servers.a.env]\nFOO = s3cr3t\n",
      "p/.codex/config.toml": "api_token = s3cr3t\n",
    })("p");
    expect(r.warnings).toHaveLength(3);
    expect(toMarkdown(r)).not.toMatch(/s3c/);
  });
  it("reads Codex hooks from nested arrays of tables", async () => {
    const r = await setup({
      "h/.codex/config.toml": '[[hooks.PreToolUse]]\nmatcher = "Bash"\n[[hooks.PreToolUse.hooks]]\ntype = "command"\ncommand = "a"\n[[hooks.PreToolUse]]\n[[hooks.PreToolUse.hooks]]\ncommand = "b"\n',
    })("p");
    expect(r.hooks.map((h) => `${h.event}:${h.matcher}:${h.command}`)).toEqual(["PreToolUse:Bash:a", "PreToolUse::b"]);
  });
  it("lists nothing twice when run in the home directory", async () => {
    const r = await setup({
      "h/.claude/settings.json": JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say" }] }] } }),
      "h/.cursor/mcp.json": JSON.stringify({ mcpServers: { a: { command: "a" } } }),
      "h/.config/opencode/opencode.json": JSON.stringify({ mcp: { z: { type: "local", command: ["z"] } } }),
    })("h");
    expect(r.hooks.map((h) => h.scope)).toEqual(["user"]);
    expect(r.mcp.map((m) => `${m.scope}:${m.name}`)).toEqual(["user:a", "user:z"]);
  });
});

describe("regression: broken TOML", () => {
  it("a Codex config.toml that fails to parse is named in the report warnings, without crashing", async () => {
    const base = mkdtempSync(join(tmpdir(), "agentinfo-t-"));
    const home = join(base, "h");
    write(home, { ".codex/config.toml": 'model = "o3"\n[mcp_servers.broken\ncommand = "x"\n', ".gemini/settings.json": JSON.stringify({ mcpServers: { ok: { command: "y" } } }) });
    const r = await collect({ home, cwd: join(base, "p"), env: { PATH: "" }, platform: "linux", versions: false });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/\.codex\/config\.toml: invalid TOML \(line 2: bad table header/);
    expect(r.mcp.map((m) => m.name)).toEqual(["ok"]); // the rest of the report still works
    const md = toMarkdown(r, { home });
    expect(md).toMatch(/\*\*Warnings\*\*\n\n- ~\/\.codex\/config\.toml: invalid TOML \(line 2/);
  });
});
