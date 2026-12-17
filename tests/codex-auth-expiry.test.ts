import type { execFile } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { checkCodexAuthExpiry, defaultCodexAuthFile } from "../src/codex-auth-expiry.js";
import { probeCodexSandbox } from "../src/codex-sandbox.js";

const NOW = new Date("2026-12-17T12:00:00Z");
const jwt = (exp: number) =>
  `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;
const auth = (token: unknown) => JSON.stringify({ tokens: { access_token: token } });
const at = (offsetMs: number) => Math.floor((NOW.getTime() + offsetMs) / 1000);
const check = (content: string | Error) =>
  checkCodexAuthExpiry({
    authFile: "/x/auth.json",
    now: () => NOW,
    readFileImpl: () => {
      if (content instanceof Error) throw content;
      return content;
    },
  });

describe("checkCodexAuthExpiry", () => {
  it("reports valid with minutes left", () => {
    expect(check(auth(jwt(at(3_600_000))))).toEqual({ state: "valid", minutesLeft: 60 });
  });
  it("reports expired", () => {
    expect(check(auth(jwt(at(-600_000)))).state).toBe("expired");
    expect(check(auth(jwt(at(0)))).state).toBe("expired");
  });
  it.each([
    ["missing file", new Error("ENOENT")],
    ["not json", "nope"],
    ["no tokens", "{}"],
    ["opaque token", auth("not-a-jwt")],
    ["non-numeric exp", auth(`h.${Buffer.from('{"exp":"x"}').toString("base64url")}.s`)],
    ["non-string token", auth(42)],
  ])("fails open to unknown: %s", (_name, content) => {
    expect(check(content as string | Error).state).toBe("unknown");
  });
  it("honours CODEX_HOME", () => {
    expect(defaultCodexAuthFile({ CODEX_HOME: "/c" })).toBe("/c/auth.json");
  });
});

describe("probeCodexSandbox login expiry", () => {
  const okExec = vi.fn((_c: string, _a: string[], _o: unknown, cb: (e: null, o: string, r: string) => void) => {
    cb(null, "", "");
    return {};
  }) as unknown as typeof execFile;
  const probe = (content: string) =>
    probeCodexSandbox({
      execFileImpl: okExec,
      now: () => NOW,
      authExpiry: { authFile: "/x/auth.json", readFileImpl: () => content },
    });

  it("refuses pre-model with a re-login reason and no token content", async () => {
    const token = jwt(at(-3_600_000));
    const result = await probe(auth(token));
    expect(result.available).toBe(false);
    expect(result.reason).toMatch(/re-login needed/);
    expect(JSON.stringify(result)).not.toContain(token);
  });
  it("stays available for a valid or unreadable login", async () => {
    expect((await probe(auth(jwt(at(3_600_000))))).available).toBe(true);
    expect((await probe("garbage")).available).toBe(true);
  });
});
