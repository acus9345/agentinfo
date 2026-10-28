import { describe, expect, it } from "vitest";
import { parseJsonc, parseToml, stripJsonc } from "../src/parse.js";

describe("jsonc", () => {
  it("comments and trailing commas", () => {
    expect(parseJsonc(`{
      // line
      "a": 1, /* block */ "b": [1, 2,],
      "url": "http://x//y", "s": "/* not a comment */",
    }`)).toEqual({ a: 1, b: [1, 2], url: "http://x//y", s: "/* not a comment */" });
  });
  it("escaped quotes inside strings", () => {
    expect(parseJsonc(String.raw`{"a": "x\" // y", "b": 2}`)).toEqual({ a: 'x" // y', b: 2 });
  });
  it("BOM and invalid input", () => {
    expect(parseJsonc("\uFEFF{\"a\":1}")).toEqual({ a: 1 });
    expect(() => parseJsonc("{ nope")).toThrow();
    expect(stripJsonc("[1,]")).toMatch(/^\[1\s*\]$/);
  });
});

describe("toml", () => {
  it("tables, dotted and quoted keys, arrays of tables", () => {
    const t = parseToml(`
# top
model = "o3" # trailing
n = 3
f = 1.5
ok = true
[mcp_servers.a]
command = 'npx'
args = ["-y", "pkg",
  "--x"]
env = { K = "v", "Q.R" = 'w' }
[mcp_servers."b c".env]
X = "1"
a.b.c = 2
[[profiles]]
name = "one"
[[profiles]]
name = "two"
`);
    expect(t).toEqual({
      model: "o3", n: 3, f: 1.5, ok: true,
      mcp_servers: { a: { command: "npx", args: ["-y", "pkg", "--x"], env: { K: "v", "Q.R": "w" } }, "b c": { env: { X: "1", a: { b: { c: 2 } } } } },
      profiles: [{ name: "one" }, { name: "two" }],
    });
  });
  it("strings: escapes, multiline, literal", () => {
    const t = parseToml(`a = "q\\"t\\n"\nb = """\nline1\nline2"""\nc = '''raw\\n'''\nd = "has # hash"`);
    expect(t).toEqual({ a: 'q"t\n', b: "line1\nline2", c: "raw\\n", d: "has # hash" });
  });
  it("tolerates junk lines without throwing", () => {
    expect(() => parseToml("this is not toml\n[ok]\nx = 1")).not.toThrow();
    expect(parseToml("[ok]\nx = 1\n")).toEqual({ ok: { x: 1 } });
    expect(parseToml("")).toEqual({});
  });
});
