import { describe, expect, it } from "vitest";
import {
  AUTH_FAILURE_KIND,
  AUTH_FAILURE_TAG,
  DEPS_DRIFT_FAILURE_KIND,
  DEPS_DRIFT_FAILURE_TAG,
  CODEX_AUTH_EXPIRED_FAILURE_KIND,
  classifyClaudeFailure,
  classifyCodexFailure,
  driftFailureClassification,
} from "../src/failure-classification.js";

describe("classifyClaudeFailure", () => {
  it("classifies the real overnight 401 log excerpt (issue #129) as AUTH_FAILED", () => {
    // Verbatim shape from ~/.hugin/logs/<task>.log in the issue.
    const output = [
      '[system] {"type":"system","subtype":"init","apiKeySource":"none","mcp_servers":[]}',
      'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"Invalid authentication credentials"},"request_id":"req_011CcdhH87LLqmvP9Fy5gbUe"}',
      "[SDK Error: Claude Code returned an error result: Failed to authenticate. API Error: 401 ...]",
    ].join("\n");

    const result = classifyClaudeFailure(output);
    expect(result).not.toBeNull();
    expect(result?.kind).toBe(AUTH_FAILURE_KIND);
    expect(result?.tag).toBe(AUTH_FAILURE_TAG);
    expect(result?.reason).toMatch(/401|authenticate/i);
  });

  it("detects a structured authentication_error error body", () => {
    expect(
      classifyClaudeFailure('{"error":{"type":"authentication_error"}}'),
    ).not.toBeNull();
  });

  it("does NOT classify on the apiKeySource:none tell-tale alone (needs a 401 envelope)", () => {
    // apiKeySource is a plain account field; on its own it is too weak a signal
    // (Codex review, #129). A real auth failure always also carries the 401.
    expect(classifyClaudeFailure('"apiKeySource":"none"')).toBeNull();
    expect(
      classifyClaudeFailure(
        '"apiKeySource":"none"\nFailed to authenticate. API Error: 401 ...',
      ),
    ).not.toBeNull();
  });

  it("does NOT classify a bare 'authentication_error' mention without the JSON envelope", () => {
    expect(
      classifyClaudeFailure("the tool logged authentication_error somewhere"),
    ).toBeNull();
  });

  it("returns null for a generic task-logic failure", () => {
    const output = [
      "Working on the task...",
      "[SDK Error: result error] tool execution failed: file not found",
    ].join("\n");
    expect(classifyClaudeFailure(output)).toBeNull();
  });

  it("does not misclassify a task whose prose merely mentions 401", () => {
    const output =
      "The HTTP spec defines 401 Unauthorized as an auth challenge status code.";
    expect(classifyClaudeFailure(output)).toBeNull();
  });

  it("returns null for empty / missing output", () => {
    expect(classifyClaudeFailure("")).toBeNull();
    expect(classifyClaudeFailure(null)).toBeNull();
    expect(classifyClaudeFailure(undefined)).toBeNull();
  });

  it("NEVER classifies a task's output as DEPS_DRIFT, even when it literally contains the marker (Codex review, #123)", () => {
    // DEPS_DRIFT is a synthetic, pre-flight-only signal the caller already
    // knows with certainty (see driftFailureClassification below) — it is
    // never inferred from arbitrary captured output. A regex-based inference
    // here would let a legitimate task that happens to print/discuss this
    // exact literal token (e.g. one working on this very feature) get
    // mis-tagged `failure:deps-drift` for an unrelated failure reason.
    const output =
      "Version-drift pre-flight check failed. DEPS_DRIFT: deps changed under live worker " +
      "(sdkVersion 0.2.81 → 0.2.82) — restart the worker to pick up the current on-disk SDK/binary.";
    expect(classifyClaudeFailure(output)).toBeNull();
  });

  it("does not misclassify a task whose prose merely mentions dependency drift", () => {
    const output = "I noticed the dependency versions had drifted between environments.";
    expect(classifyClaudeFailure(output)).toBeNull();
  });
});

describe("driftFailureClassification", () => {
  it("returns the trusted DEPS_DRIFT classification unconditionally", () => {
    const result = driftFailureClassification();
    expect(result.kind).toBe(DEPS_DRIFT_FAILURE_KIND);
    expect(result.tag).toBe(DEPS_DRIFT_FAILURE_TAG);
    expect(result.reason).toMatch(/restart the worker/i);
  });
});

describe("classifyCodexFailure (HUGIN-425)", () => {
  it("classifies the observed refresh-token failure as an expired login", () => {
    const out = "ERROR: Failed to refresh token: 401 Unauthorized: {\"error\":\"token_expired\"}\nmunin_memory: OAuth authorization required";
    const result = classifyCodexFailure(out);
    expect(result?.kind).toBe(CODEX_AUTH_EXPIRED_FAILURE_KIND);
    expect(result?.tag).toBe(AUTH_FAILURE_TAG);
    expect(result?.reason).toMatch(/re-login needed/);
    // Distinct from the Claude credential kind so the Claude auth alarm never fires on it.
    expect(result?.kind).not.toBe(AUTH_FAILURE_KIND);
  });
  it.each([
    "task printed: token_expired",
    "  > Failed to refresh token: 401 (quoted from a file the task printed)",
    "// comment: Failed to refresh token: 401",
    "HTTP 401 from the customer's API",
    "Failed to refresh token: 500",
    "",
  ])("does not classify %j", (out) => {
    expect(classifyCodexFailure(out)).toBeNull();
  });
  it("handles null/undefined", () => {
    expect(classifyCodexFailure(null)).toBeNull();
    expect(classifyCodexFailure(undefined)).toBeNull();
  });
});
