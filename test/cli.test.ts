import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { fixture, SECRETS } from "./fixture.js";

const CLI = join(__dirname, "..", "dist", "cli.js");
const run = (args: string[], env: NodeJS.ProcessEnv) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env });

describe("cli", () => {
  let f: ReturnType<typeof fixture>;
  let env: NodeJS.ProcessEnv;
  beforeAll(() => {
    execFileSync("npm", ["run", "build", "-s"], { cwd: join(__dirname, "..") });
    f = fixture();
    env = { PATH: `${f.bin}:${process.env.PATH ?? ""}`, HOME: f.home, USERPROFILE: f.home };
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
