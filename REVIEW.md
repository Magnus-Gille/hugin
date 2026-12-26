# Review guide — Hugin

## Worst-case failures (always block)

1. **Privacy / sensitivity leak:** a cloud runtime (`claude`, `codex`) or default
   cloud orchestrator receives `private` data, or context/dependency sensitivity
   is lowered instead of monotonically raised (`public < internal < private`).
2. **Auth / provenance conflation:** claimed `Submitted by` is treated as a
   verified submitter, task-signing verification is weakened or bypassed, or
   Broker isolation lets one principal see or rate another principal's task.
3. **Double paid run on delivery retry:** artifact delivery retry or crash
   recovery re-invokes a model merely to retry file transfer, or bypasses the
   staging/path/symlink/SHA-256 checks in `src/artifact-delivery.ts`.
4. **Path confinement / shell / policy bypass:** task path validation accepts
   protected roots, symlink escapes, or unvalidated `Base branch` refs; or
   `codex` / `claude` / `opencode` runs write-capable without both
   `trusted-code` and `Capabilities: code`.
5. **Deploy invariant regression:** `deploy-pi.sh` deploys a dirty or ambiguous
   ref, stamps `.deployed-commit` before acceptance passes, or drops `AF_NETLINK`
   from `RestrictAddressFamilies`.

## Review rules

- Every behavioral claim requires a concrete `file:line` citation and trigger.
- Convert grounded defects into failing-then-passing regression tests where
  practical; explain declined findings.
- Cap minor style/naming nits at 3 per review; prioritize correctness, security,
  and contract preservation over cosmetics.
- Skip lockfiles (`package-lock.json`), generated `dist/`, and vendored fixtures
  unless the change explicitly alters dependencies or build output.

## High-risk paths

- `src/sensitivity.ts`
- `src/runtime-registry.ts`
- `src/artifact-delivery.ts`
- `src/task-signing.ts` (and signing policy enforcement)
- `src/task-helpers.ts`
- `scripts/check.sh`, `scripts/deploy-pi.sh`
- `hugin.service`, `systemd/`, `.github/`
