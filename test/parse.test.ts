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
  it("regression: rejects broken TOML with a line number instead of accepting it silently", () => {
    expect(() => parseToml("this is not toml\n[ok]\nx = 1")).toThrow(/line 1: expected key = value/);
    expect(() => parseToml('a = 1\n[mcp_servers.x\ncommand = "x"')).toThrow(/line 2: bad table header/);
    expect(() => parseToml('[s]\ncommand = "npx')).toThrow(/line 2: unterminated/);
    expect(() => parseToml("model = gpt-5")).toThrow(/line 1: invalid value: gpt-5 \(strings need quotes\)/);
    expect(() => parseToml('args = ["a", "b"')).toThrow(/line 1: unterminated/);
    expect(() => parseToml('a = """\nnever closed')).toThrow(/line 1: unterminated multi-line string/);
    expect(() => parseToml("a =")).toThrow(/missing value/);
    expect(() => parseToml('a = "x" junk')).toThrow(/unexpected text after string/);
    expect(() => parseToml("env = { K }")).toThrow(/bad inline table entry/);
    expect(() => parseToml("[[a]")).toThrow(/bad table header/);
    expect(() => parseToml("x = [1, oops]")).toThrow(/invalid value: oops/);
  });
  it("still accepts valid edge cases", () => {
    expect(parseToml("[ok]\nx = 1\n")).toEqual({ ok: { x: 1 } });
    expect(parseToml("")).toEqual({});
    expect(parseToml("# only a comment\n\n")).toEqual({});
    expect(parseToml("d = 2026-10-29T00:38:00Z\nh = 0xff\nn = -1_000\ne = 1e3\ni = inf\nk-1 = 'v'\n[ a . b ]\nc = true")).toEqual({ d: "2026-10-29T00:38:00Z", h: 255, n: -1000, e: 1000, i: Infinity, "k-1": "v", a: { b: { c: true } } });
    expect(parseToml("[[p]]\n[[p]]\nx = 1")).toEqual({ p: [{}, { x: 1 }] });
  });
});
