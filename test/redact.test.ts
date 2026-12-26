import { describe, expect, it } from "vitest";
import { cell, isSecretName, redact } from "../src/redact.js";

describe("redact", () => {
  it.each([
    ["sk-ant-api03-AbCdEfGhIjKlMnOpQrSt", "<redacted>"],
    ["key sk-proj-AbCdEfGhIjKlMnOpQrStUv end", "key <redacted> end"],
    ["ghp_aBcDeFgHiJkLmNoPqRsTuVwX", "<redacted>"],
    ["github_pat_11ABCDEFG0123456789_abcdef", "<redacted>"],
    ["xoxp-123-456-abcdef", "<redacted>"],
    ["AKIAIOSFODNN7EXAMPLE", "<redacted>"],
    ["Authorization: Bearer abc.def.ghi123", "Authorization: <redacted>"],
    ["curl -H 'x-api-key: abc123456'", "curl -H 'x-api-key: <redacted>'"],
    ["Bearer abcdefgh12345", "Bearer <redacted>"],
    ["--token=abc --api-key xyz --verbose", "--token=<redacted> --api-key <redacted> --verbose"],
    ["--auth-token 'two words'", "--auth-token <redacted>"],
    ["API_KEY=abc node x", "API_KEY=<redacted> node x"],
    ["NODE_ENV=production node x", "NODE_ENV=<redacted> node x"],
    ["password=hunter2", "password=<redacted>"],
    ["a=b c", "a=b c"],
    ["https://user:pw@example.com/path?token=1#frag", "https://example.com/path?<redacted>"],
    ["https://hooks.slack.com/services/T0000/B0000/XXXXXXXXXXXXXXXXXXXXXXXX1", "https://hooks.slack.com/services/T0000/B0000/<redacted>"],
    ["postgres://admin:pw@db:5432/app", "postgres://db:5432/app"],
    ["sha 0123456789abcdef0123456789abcdef01234567", "sha <redacted>"],
    ["blob Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MEFCQ0RFRkdISUpLTE1OT1A", "blob <redacted>"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----", "<redacted>"],
    ["path/to/some_really_long_but_harmless_file_name_component.ts", "path/to/some_really_long_but_harmless_file_name_component.ts"],
    ['run x --config {"apiKey":"s3cr3t","b":1}', 'run x --config {"apiKey":<redacted>,"b":1}'],
    [String.raw`--config "{\"figmaApiKey\": \"s3cr3t\"}"`, String.raw`--config "{\"figmaApiKey\": <redacted>}"`],
    ["mcp-remote https://x.dev --header X-Figma-Token: s3cr3t", "mcp-remote https://x.dev --header X-Figma-Token: <redacted>"],
    ['$env:FOO = "s3cr3t"; node x', "$env:FOO = <redacted>; node x"],
    ["config:apiKey=s3cr3t", "config:apiKey=<redacted>"],
    ["Endpoint=x;AccountKey=s3cr3t", "Endpoint=x;AccountKey=<redacted>"],
    ["curl -u bob:s3cr3t https://x.dev", "curl -u <redacted> https://x.dev"],
    ["postgres://u:p@s3cr3t@db:5432/app", "postgres://db:5432/app"],
    ["postgres://u:p/s3cr3t@db:5432/app", "postgres://db:5432/app"],
    ["https://mcp.zapier.com/api/mcp/s/MWE0Nzk1ZDctNGI2ZC00OTI5==/mcp", "https://mcp.zapier.com/api/mcp/s/<redacted>/mcp"],
    ["x figd_abcdefghijklmnopqrstuvwxyz gsk_abcdefghijklmnopqrstuvwxyz", "x <redacted> <redacted>"],
    ["npm run auth:check http://localhost:3000/@scope/pkg [::1]:80 a:b", "npm run auth:check http://localhost:3000/@scope/pkg [::1]:80 a:b"],
  ])("%s", (a, b) => {
    expect(redact(a)).toBe(b);
  });
  it("replaces user names with accents, and Windows profile paths in any form", () => {
    expect(redact("owner josé, not joséphine", { user: "josé" })).toBe("owner <user>, not joséphine");
    expect(redact("c:\\users\\carol\\x")).toBe("c:\\users\\<user>\\x");
    expect(redact("C:\\\\Users\\\\carol\\\\x")).toBe("C:\\\\Users\\\\<user>\\\\x");
  });
  it("replaces home, cwd and user", () => {
    const ctx = { home: "/home/alice", cwd: "/home/alice/code/app", user: "alice" };
    expect(redact("node /home/alice/code/app/x.js && cat /home/alice/.zshrc", ctx)).toBe("node ./x.js && cat ~/.zshrc");
    expect(redact("owner alice wrote /Users/bob/x", ctx)).toBe("owner <user> wrote /Users/<user>/x");
    expect(redact("C:\\Users\\Alice\\repo", { home: "C:\\Users\\Alice" })).toBe("~\\repo");
    expect(redact("c:/users/alice/repo", { home: "C:\\Users\\Alice" })).toBe("~/repo");
    expect(redact("D:\\Users\\carol\\x")).toBe("D:\\Users\\<user>\\x");
    expect(redact("/home/alicea/x", { home: "/home/alice" })).toBe("/home/<user>/x"); // no partial home match
  });
  it("cell escapes markdown and truncates", () => {
    expect(cell("a|b\nc`d", {})).toBe("a\\|b c'd");
    expect(cell("x".repeat(100), {}, 10)).toBe("x".repeat(9) + "…");
  });
  it("isSecretName", () => {
    expect(["GITHUB_TOKEN", "apiKey", "DB_PASSWORD", "client_secret", "X-Auth"].every(isSecretName)).toBe(true);
    expect(["PATH", "DEBUG", "model"].some(isSecretName)).toBe(false);
  });
});

describe("redact: adjacent matches", () => {
  it("collapses runs of placeholders", () => {
    expect(redact("https://x.example/mcp?key=AKIAIOSFODNN7EXAMPLE")).toBe("https://x.example/mcp?<redacted>");
    expect(redact("sk-ant-api03-AbCdEfGhIjKlMnOpQrStghp_aBcDeFgHiJkLmNoPqRsTuVwX")).toBe("<redacted>");
  });
});

describe("regression: Windows alias paths written with forward slashes", () => {
  it("an alias given as D:\\ is also replaced in its D:/ form", () => {
    const aliases = { "D:\\tools\\codex-home": "$CODEX_HOME" };
    expect(redact("D:/tools/codex-home/config.toml: invalid TOML", { aliases })).toBe("$CODEX_HOME/config.toml: invalid TOML");
    expect(redact("d:\\tools\\codex-home\\config.toml", { aliases })).toBe("$CODEX_HOME\\config.toml");
  });
});

describe("redact: cwd normalization and additional auth headers", () => {
  it("redacts Windows cwd with forward slashes and case-insensitive drive letters", () => {
    const ctx = { cwd: "C:\\Users\\Alice\\repo", home: "C:\\Users\\Alice" };
    expect(redact("c:/users/alice/repo/src/index.ts: error", ctx)).toBe("./src/index.ts: error");
    expect(redact("cwd=C:\\Users\\Alice\\repo, ok", ctx)).toBe("cwd=., ok");
  });

  it("redacts x-auth-token, proxy-authorization, and set-cookie headers", () => {
    expect(redact("curl -H 'x-auth-token: secret123'")).toBe("curl -H 'x-auth-token: <redacted>'");
    expect(redact("Proxy-Authorization: Basic dXNlcjpwYXNz")).toBe("Proxy-Authorization: <redacted>");
    expect(redact("Set-Cookie: session=abcdef123456")).toBe("Set-Cookie: <redacted>");
  });
});
