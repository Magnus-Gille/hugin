/**
 * Model-free Codex login expiry check (HUGIN-425).
 *
 * `codex login status` stays green after the ChatGPT access token expired, and
 * the failure only shows up mid-task as an opaque exit 1. This reads ONLY the
 * `exp` claim of the access token from Codex's own auth file, in-process:
 * the token is never logged, returned, stored or sent anywhere, and every
 * unexpected shape resolves to "unknown", which never blocks a task (fail
 * open). It cannot detect the separate MCP-login expiry (no model-free probe
 * exists) and never logs in on the owner's behalf.
 */

import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type CodexAuthState = "valid" | "expired" | "unknown";

export interface CodexAuthExpiryResult {
  state: CodexAuthState;
  /** Whole minutes until expiry (negative once expired); only when known. */
  minutesLeft?: number;
}

export interface CodexAuthExpiryOptions {
  /** Absolute path of Codex's auth file; default `$CODEX_HOME/auth.json` or `~/.codex/auth.json`. */
  authFile?: string;
  now?: () => Date;
  readFileImpl?: (file: string) => string;
}

export function defaultCodexAuthFile(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.CODEX_HOME?.trim();
  return path.join(home || path.join(os.homedir(), ".codex"), "auth.json");
}

function jwtExpSeconds(token: unknown): number | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : null;
  } catch {
    return null;
  }
}

/** Never throws and never echoes file or token content. */
export function checkCodexAuthExpiry(options: CodexAuthExpiryOptions = {}): CodexAuthExpiryResult {
  const read = options.readFileImpl ?? ((file: string) => readFileSync(file, "utf8"));
  const nowMs = (options.now ?? (() => new Date()))().getTime();
  try {
    const doc = JSON.parse(read(options.authFile ?? defaultCodexAuthFile())) as {
      tokens?: { access_token?: unknown };
    };
    const exp = jwtExpSeconds(doc?.tokens?.access_token);
    if (exp === null) return { state: "unknown" };
    const minutesLeft = Math.floor((exp * 1000 - nowMs) / 60_000);
    return { state: exp * 1000 <= nowMs ? "expired" : "valid", minutesLeft };
  } catch {
    return { state: "unknown" };
  }
}
