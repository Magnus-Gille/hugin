/**
 * Credential resolution for friction-mcp (HUGIN-418).
 *
 * Supports reading the Munin bearer token from an absolute, regular,
 * mode-0600 JSON credentials file (`MUNIN_CREDENTIALS_FILE`) containing
 * `{ "auth_token": "..." }` (matching grimnir's
 * docs/runbook-munin-service-principals.md), falling back to the legacy inline
 * `MUNIN_API_KEY` env var only when `MUNIN_CREDENTIALS_FILE` is unset.
 */

import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

export interface CredentialResolutionEnv {
  MUNIN_CREDENTIALS_FILE?: string;
  MUNIN_API_KEY?: string;
}

const VALID_TOKEN_PATTERN = /^[\x21-\x7E]+$/;

export function resolveMuninApiKey(env: CredentialResolutionEnv = process.env): string {
  const credentialsFile = env.MUNIN_CREDENTIALS_FILE?.trim();
  if (credentialsFile) {
    if (!isAbsolute(credentialsFile)) {
      throw new Error("MUNIN_CREDENTIALS_FILE must be an absolute path");
    }

    let fd: number;
    try {
      fd = openSync(
        credentialsFile,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ELOOP") {
        throw new Error(
          "MUNIN_CREDENTIALS_FILE must be a regular file (not a symlink or directory)",
        );
      }
      throw err;
    }

    let raw: string;
    try {
      const stats = fstatSync(fd);
      if (!stats.isFile()) {
        throw new Error(
          "MUNIN_CREDENTIALS_FILE must be a regular file (not a symlink or directory)",
        );
      }
      if ((stats.mode & 0o077) !== 0) {
        throw new Error(
          "MUNIN_CREDENTIALS_FILE has overly permissive mode; require owner-only permissions (0600)",
        );
      }
      if (typeof process.getuid === "function" && stats.uid !== process.getuid()) {
        throw new Error("MUNIN_CREDENTIALS_FILE must be owned by the current user");
      }
      raw = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("MUNIN_CREDENTIALS_FILE is not valid JSON");
    }

    const authToken =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).auth_token
        : undefined;

    if (typeof authToken !== "string" || authToken.trim() === "") {
      throw new Error("MUNIN_CREDENTIALS_FILE must contain a non-empty string 'auth_token'");
    }
    const trimmed = authToken.trim();
    if (!VALID_TOKEN_PATTERN.test(trimmed)) {
      throw new Error("MUNIN_CREDENTIALS_FILE 'auth_token' contains invalid characters");
    }
    return trimmed;
  }

  const inlineKey = env.MUNIN_API_KEY;
  if (!inlineKey || inlineKey.trim() === "") {
    throw new Error("missing required env MUNIN_CREDENTIALS_FILE or MUNIN_API_KEY");
  }
  return inlineKey;
}
