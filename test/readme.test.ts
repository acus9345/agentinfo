import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const readme = readFileSync(join(__dirname, "..", "README.md"), "utf8");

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
