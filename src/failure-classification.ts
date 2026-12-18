/**
 * Failure classification for Hugin task results (issue #129).
 *
 * A task that fails because the runtime could not authenticate (an expired or
 * absent Pi Claude Code credential → HTTP 401) is indistinguishable, from the
 * outside, from a generic task-logic failure: the `failed` tag carries no
 * reason and the 401 is buried in the raw Pi log. That silently drains the
 * whole overnight queue with no visible cause.
 *
 * This module turns that into a legible, machine-readable signal so the
 * dispatcher can tag auth/credential failures distinctly (`failure:auth`) and
 * write the reason into the task's Munin result — instead of an opaque
 * `failed`. Pure and side-effect-free so it can be unit-tested without the SDK.
 */

/** Distinct status tag applied to a task that failed to authenticate. */
export const AUTH_FAILURE_TAG = "failure:auth";

/** Machine-readable failure kind rendered into the result document. */
export const AUTH_FAILURE_KIND = "AUTH_FAILED";

/**
 * Distinct status tag applied to a task refused by the version-drift
 * pre-flight check (issue #123: on-disk SDK/binary changed under a live
 * worker — see src/version-drift.ts).
 */
export const DEPS_DRIFT_FAILURE_TAG = "failure:deps-drift";

/** Machine-readable failure kind rendered into the result document. */
export const DEPS_DRIFT_FAILURE_KIND = "DEPS_DRIFT";

export interface FailureClassification {
  /** Failure kind, e.g. `AUTH_FAILED`. Rendered as `- **Failure kind:** …`. */
  kind: string;
  /** Distinct status tag, e.g. `failure:auth`. */
  tag: string;
  /** Human-readable one-line reason for the structured result / status. */
  reason: string;
}

// Patterns that, in the captured output of a Claude SDK run, uniquely indicate
// an authentication/credential failure rather than a task-logic error. Kept
// deliberately narrow (Codex review, #129): each is a full API-error envelope
// or a structured Anthropic error body — NOT a bare token like "401",
// "authentication_error", or `apiKeySource:"none"`, which a failed task could
// legitimately print (e.g. a task testing auth, or output quoting an error).
// A real runtime auth failure always surfaces one of these anchored shapes.
const AUTH_FAILURE_PATTERNS: RegExp[] = [
  // The SDK renders a bad credential as `API Error: 401` / `status 401`.
  /\bAPI Error:\s*401\b/i,
  /\bstatus(?:\s*code)?[:\s]+401\b/i,
  // The SDK's exact combined phrasing on an auth failure.
  /Failed to authenticate\.\s*API Error:\s*401\b/i,
  // The structured Anthropic error body returned for a bad credential:
  // `"type":"authentication_error"` as a JSON field (not a bare mention).
  /"type"\s*:\s*"authentication_error"/i,
];

const DEPS_DRIFT_CLASSIFICATION: FailureClassification = {
  kind: DEPS_DRIFT_FAILURE_KIND,
  tag: DEPS_DRIFT_FAILURE_TAG,
  reason:
    "On-disk @anthropic-ai/claude-agent-sdk (or its cli.js runtime) changed under this " +
    "live worker process. Restart the worker to pick up the current on-disk SDK/binary.",
};

/**
 * Classify a failed Claude SDK task's captured output.
 *
 * Returns an {@link FailureClassification} when the output bears the signature
 * of an authentication/credential failure (401, `authentication_error`,
 * `apiKeySource: none`, …); otherwise `null` (a generic failure the caller
 * should surface as before).
 *
 * The caller is responsible for only invoking this on an actual failure
 * (non-zero, non-timeout, non-cancelled) — a successful run whose text happens
 * to quote "401" is never passed in.
 *
 * DEPS_DRIFT is deliberately NOT inferred here (Codex review, issue #123): a
 * regex over arbitrary task output could false-positive on a legitimate task
 * that happens to print/discuss a similar marker for an unrelated reason,
 * silently overwriting its real failure reason. The version-drift pre-flight
 * short-circuit (src/index.ts) already knows with certainty it refused a task
 * for drift — it calls {@link driftFailureClassification} directly instead of
 * round-tripping through this regex classifier.
 */
export function classifyClaudeFailure(
  output: string | null | undefined,
): FailureClassification | null {
  if (!output) return null;
  if (AUTH_FAILURE_PATTERNS.some((re) => re.test(output))) {
    return {
      kind: AUTH_FAILURE_KIND,
      tag: AUTH_FAILURE_TAG,
      reason:
        "Runtime failed to authenticate (HTTP 401 — expired or absent Pi Claude credential). " +
        "Refresh the Pi's Claude Code credential to unblock autonomous tasks.",
    };
  }
  return null;
}

/**
 * Trusted DEPS_DRIFT classification for the version-drift pre-flight
 * short-circuit (issue #123). The caller already knows with certainty this is
 * a drift refusal (it generated the synthetic result itself) — this is never
 * inferred from output text. See {@link classifyClaudeFailure}'s doc comment
 * for why that distinction matters.
 */
export function driftFailureClassification(): FailureClassification {
  return DEPS_DRIFT_CLASSIFICATION;
}

/** Machine-readable failure kind for a Codex run whose ChatGPT login could not be refreshed. */
export const CODEX_AUTH_EXPIRED_FAILURE_KIND = "CODEX_AUTH_EXPIRED";

// Anchored to the start of a line, with Codex's optional `ERROR:` prefix (HUGIN-425,
// observed 2026-11-28; see the ticket for the exact line). A bare "401" or
// "token_expired" mention, or a quoted/indented copy of the line, is not enough.
const CODEX_AUTH_EXPIRED_PATTERN = /^(?:ERROR:\s*)?Failed to refresh token:\s*401\b/im;

/**
 * Classify a failed Codex task's captured output as an expired login. Post-run
 * only: a model-free pre-dispatch probe for this does not exist (an expired
 * access token is normally renewed by Codex itself, so reading `exp` would
 * refuse healthy logins). The caller invokes this only on a real failure.
 * Hugin never logs in on the owner's behalf; the reason names the owner action.
 */
export function classifyCodexFailure(
  output: string | null | undefined,
): FailureClassification | null {
  if (!output || !CODEX_AUTH_EXPIRED_PATTERN.test(output)) return null;
  return {
    kind: CODEX_AUTH_EXPIRED_FAILURE_KIND,
    tag: AUTH_FAILURE_TAG,
    reason:
      "Codex could not refresh a login (HTTP 401): re-login needed on this host (owner action: " +
      "`codex login`, and check the MCP login if the output also mentions OAuth authorization). " +
      "Tasks on this runtime may keep failing until then.",
  };
}
