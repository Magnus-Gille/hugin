/**
 * Credential resolution for friction-mcp (HUGIN-418).
 *
 * Supports reading the Munin bearer token from a mode-0600 credentials file
 * (`MUNIN_CREDENTIALS_FILE`) containing `{ "auth_token": "..." }` (matching
 * grimnir's docs/runbook-munin-service-principals.md), falling back to the
 * legacy inline `MUNIN_API_KEY` env var when unset.
 */

import { lstatSync, readFileSync } from "node:fs";

export interface CredentialResolutionEnv {
  MUNIN_CREDENTIALS_FILE?: string;
  MUNIN_API_KEY?: string;
}

export function resolveMuninApiKey(env: CredentialResolutionEnv = process.env): string {
  const credentialsFile = env.MUNIN_CREDENTIALS_FILE?.trim();
  if (credentialsFile) {
    const stats = lstatSync(credentialsFile);
    if (!stats.isFile()) {
      throw new Error("MUNIN_CREDENTIALS_FILE must be a regular file (not a symlink or directory)");
    }
    if ((stats.mode & 0o077) !== 0) {
      throw new Error(
        "MUNIN_CREDENTIALS_FILE has overly permissive mode; require owner-only permissions (0600)",
      );
    }

    const raw = readFileSync(credentialsFile, "utf8");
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
    return authToken.trim();
  }

  const inlineKey = env.MUNIN_API_KEY;
  if (!inlineKey || inlineKey.trim() === "") {
    throw new Error("missing required env MUNIN_CREDENTIALS_FILE or MUNIN_API_KEY");
  }
  return inlineKey;
}
