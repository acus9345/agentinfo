import { describe, expect, it } from "vitest";
import { collect, defaultProbe, extractVersion, mcpFrom, which, type Probe } from "../src/collect.js";
import { toJson, toMarkdown } from "../src/report.js";
import { fixture, SECRETS } from "./fixture.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";

const probe: Probe = defaultProbe;

async function setup(extra: Parameters<typeof collect>[0] = {}) {
  const f = fixture();
  // host platform: the fixture's fake binaries are .cmd shims on Windows, sh scripts elsewhere
  const r = await collect({ home: f.home, cwd: f.cwd, env: { PATH: f.bin, SHELL: "/bin/zsh", CLAUDECODE: "1" }, probe, ...extra });
  const ctx = { home: f.home, cwd: f.cwd, user: "alice" };
  return { f, r, md: toMarkdown(r, ctx), json: JSON.stringify(toJson(r, ctx)) };
}

describe("collect", () => {
  it("finds agents, versions and config dirs", async () => {
    const { r } = await setup();
    const byId = Object.fromEntries(r.agents.map((a) => [a.id, a]));
    expect(byId.claude).toMatchObject({ version: "2.1.104" });
    expect(byId.codex).toMatchObject({ version: "0.46.0" });
    expect(byId.gemini?.version).toBe("0.9.0-nightly.20251020");
    expect(byId.cursor).toMatchObject({ name: "Cursor (agent CLI)" });
    expect(byId.cursor?.bin).toBeUndefined();
    expect(byId.aider).toBeUndefined(); // not executable, no config
    expect(r.system).toMatchObject({ os: process.platform, shell: "zsh", insideAgent: "Claude Code" });
  });
  it("collects MCP servers across clients and scopes", async () => {
    const { r } = await setup();
    const names = r.mcp.map((m) => `${m.client}/${m.scope}/${m.name}/${m.transport}`).sort();
    expect(names).toEqual([
      "Claude Code/local/db/stdio", "Claude Code/project/playwright/stdio", "Claude Code/user/github/stdio", "Claude Code/user/linear/http",
      "Codex/user/aws docs/http", "Codex/user/aws-docs/unknown", "Codex/user/slack/stdio",
      "Cursor/user/figma/sse", "Cursor/user/off/stdio", "Gemini CLI/user/maps/http", "VS Code/project/context7/http",
    ]);
    expect(r.mcp.find((m) => m.name === "github")).toMatchObject({ envCount: 1, target: "npx -y @modelcontextprotocol/server-github" });
    expect(r.mcp.find((m) => m.name === "slack")).toMatchObject({ envCount: 1 });
    expect(r.mcp.find((m) => m.name === "linear")?.headerCount).toBe(1);
    expect(r.mcp.find((m) => m.name === "off")?.disabled).toBe(true);
  });
  it("collects hooks, plugins, settings, instruction files and warnings", async () => {
    const { r } = await setup();
    expect(r.hooks.map((h) => `${h.scope}:${h.event}:${h.type}`)).toEqual(["user:PreToolUse:command", "user:PostToolUse:command", "user:Stop:http", "project:UserPromptSubmit:command"]);
    expect(r.hooks[1]!.async).toBe(true);
    expect(r.plugins).toEqual([
      { client: "Claude Code", name: "commit-commands", marketplace: "claude-plugins-official", version: "1.2.0", enabled: true, scope: "user" },
      { client: "Claude Code", name: "old-thing", marketplace: "acme", enabled: false, scope: "settings" },
    ]);
    expect(r.settings.find((s) => s.client === "Claude Code" && s.scope === "user")).toMatchObject({ model: "opus", extra: "defaultMode acceptEdits, 1 allow, 1 deny, env: 2 var(s)" });
    expect(r.settings.find((s) => s.client === "Codex")).toMatchObject({ model: "gpt-5-codex", extra: "approval_policy on-request" });
    expect(r.settings.find((s) => s.client === "Gemini CLI")?.model).toBe("gemini-2.5-pro");
    expect(r.instructions).toEqual([
      { file: "CLAUDE.md", lines: 1, scope: "project" }, { file: "AGENTS.md", lines: 3, scope: "project" },
      { file: ".cursor/rules/style.mdc", lines: 1, scope: "project" }, { file: "~/.claude/CLAUDE.md", lines: 2, scope: "user" },
    ]);
    expect(r.warnings.join("\n")).toMatch(/settings\.local\.json: invalid JSON/);
  });
  it("--only and --no-versions", async () => {
    let calls = 0;
    const f = fixture();
    const r = await collect({ home: f.home, cwd: f.cwd, env: { PATH: f.bin }, platform: "linux", versions: false, only: ["codex"], probe: async () => { calls++; return "1.0.0"; } });
    expect(calls).toBe(0);
    expect(r.agents.map((a) => a.id)).toEqual(["codex"]);
    expect(r.agents[0]!.version).toBeUndefined();
    expect(new Set(r.mcp.map((m) => m.client))).toEqual(new Set(["Codex"]));
    expect(r.hooks).toEqual([]);
  });
  it("handles an empty machine", async () => {
    const f = fixture();
    const r = await collect({ home: join(f.home, "nobody"), cwd: join(f.home, "nobody"), env: { PATH: "" }, platform: "linux", probe });
    expect(r.agents).toEqual([]);
    expect(toMarkdown(r)).toMatch(/_none found_/);
  });
});

describe("redaction", () => {
  it("no planted secret, home path or user name reaches Markdown or JSON", async () => {
    const { md, json, f } = await setup();
    for (const s of SECRETS) {
      expect(md).not.toContain(s);
      expect(json).not.toContain(s);
    }
    for (const out of [md, json]) {
      expect(out).not.toContain(f.home);
      expect(out).not.toMatch(/alice/);
      expect(out).not.toContain("hunter2");
    }
  });
  it("keeps what is useful for a bug report", async () => {
    const { md } = await setup();
    expect(md).toMatch(/\| Claude Code \| 2\.1\.104 \|/);
    expect(md).toMatch(/`npx -y @modelcontextprotocol\/server-github` \| 1 env/);
    expect(md).toMatch(/`https:\/\/mcp\.linear\.app\/mcp`/);
    expect(md).toMatch(/`https:\/\/hooks\.example\.com\/notify\?<redacted>`/);
    expect(md).toMatch(/`GITHUB_TOKEN=<redacted> node ~\/\.claude\/hooks\/guard\.mjs --api-key <redacted>`/);
    expect(md).toMatch(/uvx mcp-postgres postgres:\/\/db\.internal:5432\/app/);
    expect(md).toMatch(/\*\*Plugins \(2\)\*\*/);
    expect(md).toMatch(/\| `AGENTS\.md` \| project \| 3 \|/);
    expect(md).toMatch(/run from Claude Code/);
    expect(md).toMatch(/~\/\.claude\b/);
    expect(md).not.toMatch(/\n\| [^\n]*\n[^|\n]/); // tables are not broken by stray newlines
  });
  it("details wrapper", async () => {
    const f = fixture();
    const r = await collect({ home: f.home, cwd: f.cwd, env: { PATH: "" }, platform: "linux", versions: false });
    const md = toMarkdown(r, { details: true, version: "9.9.9" });
    expect(md).toMatch(/^<!-- agentinfo 9\.9\.9/);
    expect(md).toMatch(/<details><summary>Agent environment<\/summary>[\s\S]*<\/details>\n$/);
  });
});

describe("helpers", () => {
  it("extractVersion", () => {
    expect(extractVersion("2.1.104 (Claude Code)")).toBe("2.1.104");
    expect(extractVersion("codex-cli 0.46.0")).toBe("0.46.0");
    expect(extractVersion("aider v0.86.1")).toBe("0.86.1");
    expect(extractVersion("goose 1.9")).toBe("1.9");
    expect(extractVersion("no version")).toBeUndefined();
    expect(extractVersion(undefined)).toBeUndefined();
  });
  it("which honours PATHEXT on win32 and the exec bit on POSIX", () => {
    const bin = mkdtempSync(join(tmpdir(), "agentinfo-which-"));
    writeFileSync(join(bin, "codex.cmd"), "@echo 1");
    writeFileSync(join(bin, "claude"), "#!/bin/sh\n");
    chmodSync(join(bin, "claude"), 0o755);
    writeFileSync(join(bin, "aider"), "not executable");
    expect(which("codex", { PATH: bin, PATHEXT: ".EXE;.CMD" }, "win32")).toBe(join(bin, "codex.cmd"));
    expect(which("claude", { PATH: bin }, "win32")).toBeUndefined(); // extensionless is not runnable on Windows
    mkdirSync(join(bin, "dir.exe"));
    expect(which("dir", { PATH: bin }, "win32")).toBeUndefined();
    if (process.platform === "win32") return; // Windows has no exec bit and ":" would split C:\ paths
    expect(which("aider", { PATH: bin }, "linux")).toBeUndefined();
    expect(which("claude", { PATH: `/nope:${bin}` }, "linux")).toBe(join(bin, "claude"));
  });
  it("quotes arguments with spaces, so a secret is redacted as a whole", async () => {
    const m = mcpFrom("a", { command: "x", args: ["--password", "two s3cr3t words", "--config", '{"apiKey": "s3cr3t"}'] }, "C", "u", "f");
    expect(m.target).toBe(`x --password "two s3cr3t words" --config '{"apiKey": "s3cr3t"}'`);
    const { r } = await setup();
    expect(toMarkdown({ ...r, mcp: [m] })).not.toContain("s3cr3t");
  });
  it("mcpFrom shapes", () => {
    expect(mcpFrom("a", { type: "local", command: ["bunx", "x"], environment: { A: "1" } }, "OpenCode", "user", "f")).toMatchObject({ transport: "stdio", target: "bunx x", envCount: 1 });
    expect(mcpFrom("b", { type: "remote", url: "https://x/mcp" }, "OpenCode", "user", "f")).toMatchObject({ transport: "http" });
    expect(mcpFrom("c", { serverUrl: "https://x/sse" }, "Windsurf", "user", "f")).toMatchObject({ transport: "sse" });
    expect(mcpFrom("d", { type: "sse", url: "https://x/events" }, "C", "u", "f").transport).toBe("sse");
    expect(mcpFrom("e", null, "C", "u", "f")).toMatchObject({ transport: "unknown", target: "" });
    expect(mcpFrom("f", { enabled: false, command: "x" }, "C", "u", "f").disabled).toBe(true);
  });
});
