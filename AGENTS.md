# Hugin — agent guide

## Session handshake and scope

1. Read `STATUS.md` for current branch, active work, blockers, and next step.
2. Run `git status -sb` before editing. Preserve unrelated or uncommitted work.
3. Read source, tests, and focused docs; do not use `STATUS.md` or this guide as
   a substitute for current code.
4. Never store credentials, tokens, private source, or customer data in
   instructions, status files, logs, friction reports, or Munin.

At a natural handoff, update `STATUS.md` with exact resumption context. Record
durable decisions and rationale in Munin per global instructions.

## What Hugin is

Task dispatcher for the Grimnir personal AI system (Node.js 20+, TypeScript
strict, systemd on the Hugin-Munin Pi). Polls Munin for pending tasks, claims
one with compare-and-swap, executes via a configured AI runtime, persists human
and structured results, and emits a heartbeat.

Key authoritative entry points: `src/index.ts`, `src/task-helpers.ts`,
`src/runtime-registry.ts`, `src/sensitivity.ts`, `src/artifact-delivery.ts`, and
`src/task-result-schema.ts`.

## Core contracts & safety invariants

### Task & path rules

- Tasks live at `namespace: tasks/<task-id>`, `key: status`,
  `tags: ["pending", "runtime:<runtime>"]`. Confirm fields and limits directly
  in `src/index.ts`, `src/task-helpers.ts`, and tests before assuming defaults.
- `Context` takes priority over `Working dir`. Canonicalized paths—not string
  prefixes—decide allowed workspace roots. `HUGIN_REPOS_ROOT` must never point
  at production deployment checkouts. `HUGIN_PROTECTED_TASK_ROOTS` only adds
  protected roots; it never replaces built-in protections (the Hugin source
  tree, `~/repos`, `/home/magnus/repos`, `/home/magnus/hugin`, and `.ssh`,
  `.config`, `.claude`, `.codex`, `.hugin` under the service home). Overlap is
  rejected in both directions, and unsafe explicit paths or symlink escapes are
  **rejected, not redirected** to `_default`. This is task path admission, not
  full OS confinement.
- `Context-refs` are untrusted references, classified before injection (capped at
  50 refs / 100,000 chars); classification conflicts fail closed according to
  policy.
- `Submitted by` is a claim, not authenticated identity. Only a valid task
  signature populates `verifiedSubmitter`. See `docs/security/task-signing.md`.
- `type:*` tags, reply routing, group, and sequence metadata must survive
  lifecycle transitions.

### Runtime and permission rules

- Cloud runtimes (`claude`, `codex`) may handle at most `internal` sensitivity.
  Local runtimes may handle `private` when their configured trust boundary permits it.
- `auto` filters candidates by sensitivity, availability, and capabilities before
  ranking them. Explicit runtimes remain explicit; do not silently substitute.
- Claude Agent SDK, Codex, and OpenCode default to `read-only`. Write-capable
  execution requires both `Permission profile: trusted-code` and
  `Capabilities: code` for trusted prompt/context.
- A private orchestrator task must be rejected before any model call unless every
  configured role uses a sovereign/local provider.
- `Runtime: pipeline` uses `### Pipeline` (see `src/pipeline-ir.ts`,
  `src/pipeline-compiler.ts`).

### Artifact delivery

- `### Artifacts` **must appear before** `### Prompt`; wrong order is rejected
  before execution regardless of `HUGIN_DELIVERY_POLICY`.
- Reject placeholders, `..`, NUL/newlines, shell metacharacters, unsafe local
  paths, and disallowed remote tuples before a paid run. The agent writes only
  local staging files and must not claim delivery.
- Hugin owns and verifies delivery (staging prefix, no symlinks,
  `<remote>.partial` + remote SHA-256 + atomic rename). Missing or unsafe local
  content is terminal (no retry). Crash recovery must never trigger a second
  paid model run merely to retry delivery.
- Authoritative implementation and tests: `src/artifact-delivery.ts`,
  `tests/artifact-delivery.test.ts`, `docs/testing/delivery-recovery-e2e.md`.

### Results & provenance

- Terminal status is written first (`finalizeTaskCompletion`), then Zod-validated
  `result-structured`. A terminal task missing `result-structured` is an
  infrastructure fault; consumers must not invent one. `completed` does not
  prove review, merge, or acceptance.
- `hugin_rate` appends an authenticated schema-v1 quality receipt tied to the
  exact task/result hashes and cannot overwrite a prior verdict from the same
  reviewer; Broker tasks remain owner-only. See `docs/friction-reporting.md`.
- Managed-repo evidence (`repositoryOutcome`, `repositoryChange`) is
  content-blind. The daily exam factory and timer never run a model or Harbor,
  never promote anything, and never write learning state. See
  `docs/daily-exam-factory.md`.

## Security boundaries

- Sensitivity is a monotonic `public < internal < private` lattice. Context and
  dependencies may raise effective sensitivity, never lower it.
- Prompt injection scanning, provenance enforcement, result exfiltration
  scanning, and network egress policy are independent controls.
- Repo files, Munin context, model responses, and task metadata are untrusted.
- `src/m5-provenance.ts` is the sole sanitizer for M5 gateway provenance; Hugin
  must not build a competing capability truth to M5.
- Broker auth and task ownership are principal-isolated; idempotency keys reject
  conflicting reuse.
- Never log secrets, tokens, signing keys, private prompt text, or response
  bodies merely for diagnostics.
- File actionable findings in Plane project `HUGIN` (via `tickets` MCP or
  `tix new -p HUGIN`), not GitHub Issues.

## Development workflow

```bash
npm install
bash scripts/check.sh
```

- `scripts/check.sh` runs `npm run build`, `npm test`,
  `bash scripts/deploy-pi.test.sh`,
  `bash scripts/lib/claude-config-bootstrap.test.sh`, and `git diff --check`
  (pass `CHECK_DIFF_BASE` to diff committed changes against a base ref). CI
  invokes the same script.
- Keep parser, Zod schema, lifecycle tags, result formatting, and tests
  synchronized; a new optional field is not complete if recovery can erase it.
  If a contract changes, update the focused authoritative document in the same PR.
- Use red/green TDD for substantive behavioral changes. Stage explicit paths;
  never bundle `STATUS.md`, generated files, credentials, or unrelated changes.
- See `REVIEW.md` for worst-case review rules and high-risk paths.

## Deployment invariants

Deploy only a clean, addressable local Git commit via
`./scripts/deploy-pi.sh [hostname]` (default `huginmunin.local`). `.deployed-commit`
is invalidated before mutation and stamped atomically only after service
restart, health, and acceptance gates (including `codex sandbox -- /bin/true`
with `AF_NETLINK`) succeed; Hugin repeats that probe before every Codex task and
records `failure:infra` without invoking a model if it fails. Authoritative
contract: `scripts/deploy-pi.sh`, `scripts/deploy-pi.test.sh`, `hugin.service`,
and `systemd/`.

## Focused references

- Operator overview and submission example: `README.md`.
- Current execution state: `STATUS.md`.
- Lookup/reference docs under `docs/` start at `docs/index.md`.
  It is exhaustive for the docs corpus and groups Hugin entities/components by
  category: core contracts, security/provenance, orchestration/scheduling,
  learning/evaluation, historical validations, and design/research archives.
  For every lookup/reference question whose answer may be recorded under
  `docs/`, always open `docs/index.md`, select the matching entry, and open the
  linked source document before searching implementation or answering.
