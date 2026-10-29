import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { fixture, SECRETS } from "./fixture.js";

const CLI = join(__dirname, "..", "dist", "cli.js");
const run = (args: string[], env: NodeJS.ProcessEnv) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env });

describe("cli", () => {
  let f: ReturnType<typeof fixture>;
  let env: NodeJS.ProcessEnv;
  beforeAll(() => {
    execFileSync(process.execPath, [join(__dirname, "..", "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.build.json"], { cwd: join(__dirname, "..") });
    f = fixture();
    env = { PATH: `${f.bin}${delimiter}${process.env.PATH ?? ""}`, HOME: f.home, USERPROFILE: f.home, ...(process.env.ComSpec ? { ComSpec: process.env.ComSpec } : {}) };
  });
  it("prints a redacted markdown report", () => {
    const r = run(["-C", f.cwd], env);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/### Agent environment/);
    expect(r.stdout).toMatch(/\| Claude Code \| 2\.1\.104 \|/);
    expect(r.stdout).toMatch(/\*\*MCP servers \(11\)\*\*/);
    for (const s of SECRETS) expect(r.stdout).not.toContain(s);
    expect(r.stdout).not.toContain(f.home);
  });
  it("--json is parseable and redacted", () => {
    const r = run(["--json", "--no-versions", "--cwd", f.cwd], env);
    const j = JSON.parse(r.stdout) as { agents: { version?: string }[]; mcp: unknown[] };
    expect(j.agents.every((a) => a.version === undefined)).toBe(true);
    expect(j.mcp.length).toBe(11);
    for (const s of SECRETS) expect(r.stdout).not.toContain(s);
  });
  it("--only, --details, --version, --help", () => {
    const r = run(["--only=codex", "--details", "-C", f.cwd], env);
    expect(r.stdout).toMatch(/<details>/);
    expect(r.stdout).toMatch(/\*\*MCP servers \(3\)\*\*/);
    expect(r.stdout).not.toMatch(/Claude Code \|/);
    expect(run(["-v"], env).stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(run(["--help"], env).stdout).toMatch(/envinfo for AI coding agents/);
  });
  it("usage errors exit 2", () => {
    const a = run(["--only", "nope"], env);
    expect(a.status).toBe(2);
    expect(a.stderr).toMatch(/unknown agent id/);
    expect(run(["--bogus"], env).status).toBe(2);
    expect(run(["-C"], env).status).toBe(2);
  });
});

describe("regression: -C with a missing directory", () => {
  beforeAll(() => {
    execFileSync(process.execPath, [join(__dirname, "..", "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.build.json"], { cwd: join(__dirname, "..") });
  });
  it("prints a clear error to stderr and exits 1, with nothing on stdout", () => {
    const env = { PATH: process.env.PATH ?? "", HOME: mkdtempSync(join(tmpdir(), "agentinfo-home-")) };
    const missing = join(tmpdir(), "agentinfo-does-not-exist-" + process.pid);
    for (const args of [["-C", missing], ["--cwd", missing], ["--json", "-C", missing]]) {
      const r = run(args, env);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("");
      expect(r.stderr.trim()).toBe(`agentinfo: directory not found: ${missing}`);
    }
    const file = join(env.HOME, "a-file");
    writeFileSync(file, "x");
    const r = run(["-C", file], env);
    expect(r.status).toBe(1);
    expect(r.stderr.trim()).toBe(`agentinfo: not a directory: ${file}`);
  });
});

describe("regression: broken TOML via the CLI", () => {
  it("warns on stderr naming the file, still prints the report, exit 0", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { write } = await import("./fixture.js");
    const home = mkdtempSync(join(tmpdir(), "agentinfo-cli-t-"));
    write(home, { ".codex/config.toml": "model = gpt-5\n" });
    const proj = mkdtempSync(join(tmpdir(), "agentinfo-cli-p-"));
    const r = spawnSync(process.execPath, [CLI, "--no-versions", "-C", proj], { encoding: "utf8", env: { PATH: "", HOME: home, USERPROFILE: home } });
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/^agentinfo: warning: ~\/\.codex\/config\.toml: invalid TOML \(line 1: invalid value: gpt-5/m);
    expect(r.stderr).not.toContain(home);
    expect(r.stdout).toMatch(/### Agent environment/);
    expect(r.stdout).toMatch(/invalid TOML/);
  });
});
