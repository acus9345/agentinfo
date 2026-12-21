import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const readme = readFileSync(join(__dirname, "..", "README.md"), "utf8").replace(/\r\n/g, "\n"); // CRLF checkouts on Windows

describe("regression: README example is self-consistent", () => {
  it("every '**Section (N)**' header in the example is followed by exactly N table rows", () => {
    const re = /\*\*([A-Za-z ]+) \((\d+)\)\*\*\n\n((?:\|.*\n)+)/g;
    const seen: string[] = [];
    for (const m of readme.matchAll(re)) {
      const rows = m[3]!.trimEnd().split("\n").slice(2); // header + separator
      expect(rows.length, `${m[1]} says ${m[2]}`).toBe(Number(m[2]));
      seen.push(m[1]!);
    }
    expect(seen).toEqual(expect.arrayContaining(["MCP servers", "Hooks", "Plugins"]));
  });
  it("contains no planted fixture secret or fixture home path", async () => {
    const { SECRETS } = await import("./fixture.js");
    for (const s of SECRETS) expect(readme).not.toContain(s);
    expect(readme).not.toMatch(/\/tmp\/agentinfo-|alice/);
  });
});

describe("regression (second audit): the envinfo claim on line 3 matches the comparison table", () => {
  const line3 = readme.split("\n")[2]!;
  const row = readme.split("\n").find((l) => l.startsWith("| [`envinfo`]"))!;
  it("has no star count", () => {
    expect(line3).not.toMatch(/★|\bstars?\b/i);
  });
  it("names the same agents the table says envinfo prints versions for", () => {
    const agents = /print (.+?) \*\*versions\*\*/.exec(row)?.[1];
    expect(agents).toBe("Claude Code, Codex, Cursor Agent and opencode");
    expect(line3).toContain(`**versions** of ${agents}`);
    expect(line3).toContain("OS, Node, browsers and npm packages");
    expect(row).toContain("OS, Node, browsers, npm packages");
  });
});
