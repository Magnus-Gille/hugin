import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { resolveMuninApiKey } from "../src/friction-credentials.js";

describe("resolveMuninApiKey (HUGIN-418)", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hugin-creds-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("reads auth_token from a mode-0600 JSON file and prefers it over MUNIN_API_KEY", () => {
    const file = join(dir, "creds.json");
    writeFileSync(file, JSON.stringify({ auth_token: "  tok-from-file  " }), { mode: 0o600 });
    chmodSync(file, 0o600);

    expect(
      resolveMuninApiKey({
        MUNIN_CREDENTIALS_FILE: file,
        MUNIN_API_KEY: "inline-legacy",
      }),
    ).toBe("tok-from-file");
  });

  test("rejects group/world-readable credentials file without leaking contents", () => {
    const file = join(dir, "creds.json");
    writeFileSync(file, JSON.stringify({ auth_token: "secret-should-not-leak" }), { mode: 0o644 });
    chmodSync(file, 0o644);

    expect(() => resolveMuninApiKey({ MUNIN_CREDENTIALS_FILE: file })).toThrow(/0600/);
    expect(() => resolveMuninApiKey({ MUNIN_CREDENTIALS_FILE: file })).not.toThrow(/secret-should-not-leak/);
  });

  test("rejects symlink credentials file", () => {
    const target = join(dir, "real.json");
    const link = join(dir, "link.json");
    writeFileSync(target, JSON.stringify({ auth_token: "tok" }), { mode: 0o600 });
    chmodSync(target, 0o600);
    symlinkSync(target, link);

    expect(() => resolveMuninApiKey({ MUNIN_CREDENTIALS_FILE: link })).toThrow(/regular file/);
  });

  test("rejects invalid JSON and missing auth_token", () => {
    const badJson = join(dir, "bad.json");
    writeFileSync(badJson, "{nope", { mode: 0o600 });
    chmodSync(badJson, 0o600);
    expect(() => resolveMuninApiKey({ MUNIN_CREDENTIALS_FILE: badJson })).toThrow(/valid JSON/);

    const missingField = join(dir, "empty.json");
    writeFileSync(missingField, JSON.stringify({ token: "wrong-key" }), { mode: 0o600 });
    chmodSync(missingField, 0o600);
    expect(() => resolveMuninApiKey({ MUNIN_CREDENTIALS_FILE: missingField })).toThrow(/auth_token/);
  });

  test("falls back to inline MUNIN_API_KEY when MUNIN_CREDENTIALS_FILE is unset", () => {
    expect(resolveMuninApiKey({ MUNIN_API_KEY: "legacy-tok" })).toBe("legacy-tok");
  });

  test("throws when neither credential source is provided", () => {
    expect(() => resolveMuninApiKey({})).toThrow(/MUNIN_CREDENTIALS_FILE or MUNIN_API_KEY/);
  });
});
