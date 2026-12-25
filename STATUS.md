# Hugin — Status

## 2026-09-28 — production restored at `652d373`

- **Deployed** `652d3732cafdfd8db9215a0fca5c0d1856603b8c` (#391 fresh-host
  deploy fix + #393 worker liveness) with `./scripts/deploy-pi.sh`. Attempt 1
  failed host resolution before any remote change; attempt 2 hit an SSH
  timeout during a network route change and left the host markerless as
  designed; the idempotent third run passed every acceptance gate.
- **Verified:** `.deployed-commit` equals the SHA; `hugin.service` and both
  timers active; `/health` ok with `codex_sandbox.available: true`;
  `hugin-liveness` reports `healthy-idle`; the broker answers authenticated
  requests on its tailnet port; the M5 gateway credential (#394, rotated via
  the gateway's staged workflow, expires 2026-10-27) authenticates; an
  end-to-end `Runtime: homeserver` canary returned the expected answer.
- **Correction to the 2026-09-27 entry:** there was no queued task to resume.
  The one pending task had already been completed by an owner-selected inline
  fallback and cancelled, so acceptance used synthetic canaries instead.
- Closed #389, #390, #394.

**Next:** #396 (a gateway escalation is recorded as `completed` with empty
output; cold-load request fails before the task timeout); #395 (one-command key
rotation + expiry warning before 2026-10-27); consumers of the liveness contract
are tracked in their own repositories.

## 2026-09-27 — production outage diagnosed; fresh-host deploy fix in review

- **Outage:** Hugin has not run in production since 2026-08-29 (last
  `tasks/_heartbeat` at 10:11Z). The service host's SD card failed and its OS
  was reinstalled; the 2026-09-02 recovery restored only Munin and Heimdall.
  On the rebuilt host there is no `hugin.service` unit, no `.env`, no build,
  and no `.deployed-commit`. The worker did not crash; it was never redeployed.
  Pending tasks queued silently in the meantime (#389).
- **Fresh-host deploy defects (#390), fixed on `fix/390-fresh-host-path`
  (PR #391, head `9ecf0ad`):** standalone Codex now installs into
  `~/.local/bin`, which neither the unit PATH nor the deploy preflight's SSH
  shell covered; and the research Pi install assumed a user-writable npm global
  prefix (`/usr` on a fresh host). The unit PATH now lists
  `~/.npm-global/bin` before `~/.local/bin` (so the pinned research `pi` still
  wins), the install uses an explicit `$HOME/.npm-global` prefix, and the
  Codex preflight reuses the unit's PATH as the single source of truth.
- **In progress:** `feat/389-worker-liveness` (deterministic worker-liveness
  check + `hugin-liveness` CLI). An `.env` template is being prepared; the
  original file was lost with the SD card.

**Verification:** #390 red/green (1 vitest + 5 deploy-test assertions failed
on `main`, pass after), `bash scripts/deploy-pi.test.sh`, `npm run build`, full
`npm test` (177 files / 2,816 tests, 3 skipped), `git diff --check`; the real
Codex preflight passes on the target host. PR CI pending.

**Next:** merge #391 after green CI; recreate the host `.env` (owner-held
secrets); deploy the exact merged SHA through `./scripts/deploy-pi.sh` with
owner confirmation; verify `/health`, the timers, and a fresh heartbeat; then
let the one queued task run exactly once. Related fleet follow-ups are routed
to their owning repos (grimnir#204, grimnir#206, munin-memory#330, mimir#38,
brokkr#131).

## 2026-08-02 — #339 pi-harness pre-spawn abort gap fixed

- Branch `codex/issue-339-worktree-binding` now re-checks `req.signal.aborted`
  immediately before the final `pi` spawn, after async launch-CWD / worktree
  binding verification and argument construction. An abort that fires during
  pre-spawn binding verification now returns a no-spend `Process aborted before
  it started` result instead of launching the harness after the signal already
  fired.
- `tests/orchestrator/worker-executor.test.ts` now covers the reproduced abort
  window directly: the signal fires while launch-CWD resolution is still in
  progress, and the regression asserts that no `pi` child is spawned.

**Verification:** red/green focused `npm test -- tests/orchestrator/worker-executor.test.ts`
(103 tests, reproduced failure first, then passed), full `npm test` (167 files /
2,640 tests, 3 skipped), and `git diff --check` passed.

**Next:** obtain independent review on the exact committed head, then wait for
green PR CI before any merge decision. No deployment or unrelated repository
mutation occurred.

## 2026-08-01 — #339 managed checkout / pi-harness binding hardening

- Branch `codex/issue-339-worktree-binding` now fails closed before any managed
  checkout mutation when the selected repo path is non-canonical, escapes the
  canonical managed root, or is only a subdirectory of the git toplevel.
- First-turn writable binding verification now includes ignored leftovers, so
  pre-existing `.env`, `node_modules`, and similar ignored state cannot be
  admitted into a fresh bound orchestrator run.
- Pi-harness dirty continuation now requires a successful prior turn on the
  same bound worktree; any failed or aborted turn taints that binding for the
  rest of the run. Trusted-code pi-harness workers on scratch/files/non-managed
  workspaces are refused instead of silently downgraded, and post-gate
  admission refusals now preserve `repositoryOutcome: checkout-contaminated`.

**Verification:** focused binding/admission/dispatcher/worker suites (198
tests), full `npm test` (166 files / 2,625 tests, 3 skipped), `npm run build`,
and `git diff --check` passed.

**Next:** obtain independent review on the exact committed head before any
merge decision. No deployment, network mutation, or cross-repo change occurred.

## 2026-08-01 — #340 content-blind tracing propagation (local issue branch)

- Branch `codex/issue-340-content-blind-tracing` in
  `/private/tmp/hugin-340-content-blind-tracing` adds a manual, optional
  content-blind tracing layer for Hugin. Broker submit now accepts strict W3C
  `traceparent`, replaces malformed inbound context, strips/rejects baggage, and
  persists only a sanitized `### Trace context` section in task documents.
- The dispatcher now parses persisted trace context at claim time, emits
  content-blind queue and execution spans, passes execution-child trace context
  into homeserver gateway calls, and records separate publication and
  result-recording spans. Export remains disabled by default unless an explicit
  `HUGIN_TRACE_EXPORT_PATH` is configured.
- Validated native review follow-up now keeps production trace export
  non-blocking and fail-open with a bounded in-memory queue plus deterministic
  test-only flush seam, rejects persisted `task_class` / `runtime_lane` values
  outside explicit closed allowlists, degrades Heimdall authenticated
  learning-task preflight status to `unknown` once the last observation reaches
  the fixed 15-minute freshness bound (or when its timestamp is future or
  malformed), and marks result-recording spans `degraded` with the fixed
  allowlisted `structured-result-write-failed` class when the terminal status
  write succeeds but `result-structured` does not.
- Homeserver gateway requests now propagate only `traceparent`, never baggage.
  A new producer-owned Heimdall status panel reports authenticated
  learning-task preflight success/failure using only coarse error classes. The
  tracing serializer remains deny-by-default and excludes prompt/result text,
  repository paths, URLs, baggage, tool payloads, exception detail, and other
  content-bearing fields.
- Focused regression coverage now proves that a never-resolving exporter cannot
  block span completion or grow beyond the bounded queue, hostile persisted
  trace labels are ignored rather than propagated, preflight freshness
  boundaries fail closed to `unknown`, and dispatcher-side structured-result
  trace classification never leaks exception text.
- Added focused regression coverage for inbound continuation/replacement,
  async/retry parentage, sampling/export loss, bounded allowlisted envelopes,
  broker persistence of sanitized trace context, homeserver propagation of the
  fixed shared join fixture, and the content-blind preflight panel.

**Verification:** focused tracing/preflight/dispatcher suites (3 files / 82
tests), `npm run build`, full `npm test` (165 files / 2,578 tests, 3 skipped),
and `git diff --check` all passed on Saturday, August 1, 2026. Deployment
script checks were not rerun because this follow-up did not touch deployment
scripts.

**Next:** keep this branch local until independent review lands; no deploy,
push, PR mutation, or cross-repo change has been performed from this session.

## 2026-07-28 — #336 W5 roster provenance verification (draft PR #337)

- Branch `codex/issue-336-roster-producer` restores W4 receipt verification
  before Hugin emits an outer Ed25519 provenance signature. The trusted W4
  key store, protected combined-Gille base provider, and protected clock are
  composition-owned dependencies; caller content cannot provide or substitute
  verifier authority.
- The producer fails closed for missing/invalid dependencies, invalid HMAC,
  expiry, invalid clocks, stale bases, and evidence mismatches. The current
  base remains bound with the combined baseline, candidate/evidence,
  policy/constitution, principal, and complete proposal content.
- Regenerated fixture-only positive, adversarial, and public-key artifacts are
  byte-pinned. No actuator, deployment, trust-root configuration, arming, or
  live canary occurred.

**Verification:** focused roster producer suite (23 tests), `npm run build`,
and full `npm test` (162 files / 2,535 tests) passed. `git diff --check` passed.

**Next:** commit and push the verified draft-PR head, then obtain independent
review and green GitHub CI before any merge decision.

## 2026-07-26 — #324 legacy daily journal analysis retired (pending merge/deploy)

- Branch `codex/retire-daily-journal-analysis` removes the legacy system timer,
  service, submission shell script, bounded input builder, and their dedicated
  tests. A systemd-unit regression test now guards against restoring any of those
  executable artifacts. The generic dispatcher `Group: daily-analysis` parser is
  unrelated and intentionally remains.
- Post-merge host action remains required: disable and stop
  `hugin-daily-analysis.timer`, then verify both `is-enabled` and `is-active`
  report inactive/disabled. This branch does not mutate the control host.

**Latest session:** 2026-07-15 (Codex) — **Quality Receipt v1 merged,
deployed, and live**
**Production feature tree:** `935a10abb6adc00d1fbf6715569295f335d2245d`
via merged PR [#227](https://github.com/Magnus-Gille/hugin/pull/227), closing
[#216](https://github.com/Magnus-Gille/hugin/issues/216). The session-close
record itself was merged separately in documentation-only PR #228.

## Latest — execution success and semantic acceptance are separate signals

- Current normal task results now carry an explicit repository outcome,
  including managed no-op and publication-failure states. A successful process
  exit is therefore preserved as execution evidence without being mislabeled as
  a useful repository change or an accepted answer.
- `hugin_rate` and `POST /v1/delegate/rate` append authenticated Quality Receipt
  v1 verdicts bound to the exact task-status bytes, structured-result bytes,
  repository base/head, and diff hash. Identical retries are idempotent;
  changed verdicts from the same reviewer conflict; stale bindings, malformed
  ledgers, and disagreeing receipts fail closed.
- Reviewer independence is explicit (`independent`, `self`, or `unknown`). The
  server prevents a verified task submitter/Broker owner from claiming
  independence. For other principals it remains an authenticated attestation,
  not proof of organizational separation.
- The learning collector and daily exam factory consume only exact-bound receipt
  summaries. Independent acceptance is retained as product-quality evidence but
  does not automatically turn a task into a golden exam oracle. Experiment
  promotion now requires at least one independently accepted challenger
  observation even when configured rated coverage is zero.
- Historical Broker results and legacy flat feedback remain readable, but legacy
  feedback is never promoted to bound quality evidence. There is no multi-key
  Munin transaction across status/result/feedback; exact hash matching makes a
  later mismatch ineligible rather than silently joining it.
- Review fixed canonical hashing of optional fields, corrupt-ledger handling,
  conflicting-receipt aggregation, candidate-readiness overclaim,
  classification preservation, and repository-outcome derivation. Claude Fable
  was unavailable because of its spend limit and Opus returned no bounded review
  output, so the final adversarial review was performed with Codex.
- Acceptance passed: TypeScript build; 112 files / 1,842 tests; deployment and
  bootstrap shell suites; `git diff --check`; GitHub CI; exact-SHA Pi deployment;
  active service; loopback health green, polling and idle with queue depth zero;
  Codex sandbox available; post-deploy daily factory schema v2 with complete
  history and 1 provisional / 1 regression / 6 quarantine candidates.

**Next:** dogfood the live receipt path on a real managed-repository task, obtain
an authenticated independent verdict, and verify the collector plus daily exam
join end to end. Then implement
[#225](https://github.com/Magnus-Gille/hugin/issues/225) so managed-repository
publication failures are durable and recoverable, before feeding qualified
receipt-backed outcomes into the matched M5 champion/challenger loop. Execution,
product quality, and friction remain separate signals.

**Non-blocking operations debt:** Ratatoskr still carries independent substantive
instruction files. The deploy host-shell probe can report `NO_CODEX` while the
authoritative in-service Codex sandbox probe is green. Stale worktrees should be
cleaned only with explicit cleanup authorization.

---

**Latest session:** 2026-07-15 (Codex) — **fail-closed cross-client exposure contract merged, deployed, and live**
**Production/deployed:** `a03c829f766d51d15a628c694a69b7e33b96b777`
via merged PR [#214](https://github.com/Magnus-Gille/hugin/pull/214). The
owner-only lookup producer remains live from gille-inference
`832e6c467f65aef3b5fa345f91d6f9b595466dc8`.
**Status handoff:** `codex/hugin-exposure-final-status` in
`/private/tmp/hugin-exposure-integration-final`, based on deployed merge
`a03c829f766d51d15a628c694a69b7e33b96b777`.

## Latest — real daily task harvest now fails closed on global M5 freshness

- PR #214 traceably replaced the overlapping PR #212 implementation with the
  negotiated, independently reviewed tree. GitHub CI passed and the actual
  squash merge—not a branch SHA—was deployed to Hugin-Munin.
- Live acceptance passed: exact deploy marker; active Hugin service; active and
  enabled daily factory timer; `/health` ok, polling, queue depth zero; private
  manifest mode `0600`; schema v2; complete source history; 10 inspected tasks;
  0 provisional / 1 regression / 9 quarantine; 9 `not-checked` ineligible
  candidates plus 1 safely `incomplete`; zero eligible `not-checked` and zero
  malformed provisional states.
- A direct fixed-sentinel lookup under the deployed EnvironmentFile proved the
  minted owner credential, exact fingerprint binding, a negative match,
  complete live coverage, and all six required lanes. No secret, prompt, or
  task-derived fingerprint was printed or persisted; acceptance exposed only
  content-blind contract metadata.
- Overlapping PR #212 merged and deployed while the negotiated implementation
  was under review. Its live `ae92906` factory queried all nine prompt-bearing
  sources before eligibility, including candidates later quarantined, and used
  a divergent per-candidate schema without duplicate quarantine or the empty-day
  owner-auth smoke. Service, timer, and health were green, but that tree was not
  accepted as the integration contract.
- STATUS-only PR #213 truthfully recorded the exact `ae92906` deploy marker,
  active service/timer, healthy polling with queue depth zero, complete six-lane
  coverage, and the 0 provisional / 1 regression / 8 quarantine result. Its
  privacy interpretation was wrong: all nine lookups were unnecessary—eight
  candidates were later quarantined, while the ninth was already a local
  regression and also required no lookup. This follow-up preserves the runtime
  facts and corrects that conclusion.
- The follow-up is deliberately traceable on top of PR #213: revert runtime
  merge `ae92906`, then replay the three reviewed implementation/hardening
  commits. Its complete source, docs, and tests tree is byte-equivalent to
  reviewed `11953e` except for this overlap/deployment handoff in `STATUS.md`;
  no third architecture was invented.

- The daily factory now emits strict schema-v2 manifests with the original
  Munin `taskCreatedAt` and an orthogonal `crossClientExposure` snapshot. It
  uses the exact `trim-utf8-sha256-v1` contract and the deployed owner-only
  `/admin/task-exposures/lookup`; schema-v1 files are legacy/non-runnable.
- A negative match clears only the cross-client freshness prerequisite when
  capture is complete, `taskCreatedAt` is inside the inclusive coverage window,
  and all six gateway lanes are present. Positive matches become regression
  candidates regardless of negative-coverage completeness. Every auth,
  network, schema, version, timestamp, lane, or cardinality ambiguity is
  quarantined.
- Only provisional candidate hashes leave Hugin. Requests are deduplicated and
  batched to 100; private/quarantined/local-regression hashes are not sent.
  Empty days use one fixed non-task smoke digest so dead minted-owner auth
  cannot look green. For duplicate prompts, every provisional occurrence is
  quarantined and every occurrence is labeled; candidates already in regression
  or quarantine keep that safer lane.
- The snapshot records `checkedAt` plus `coverage.through` but is explicitly not
  a seal. Any future Harbor packager/runner must re-query immediately before
  freezing and again before execution. The factory still does not run Harbor or
  a model, import learning evidence, change routing, or promote anything.
- Deployment acceptance now requires schema v2 and proves every remaining
  `provisional-holdout` is `unseen-covered`. Lookup failure first atomically
  writes a safe quarantined manifest, then fails the oneshot/deployment gate so
  a stale successful snapshot cannot survive silently.
- Native Codex review found and fixed redirect leakage, snapshot-to-candidate
  binding, mixed-lane duplicate handling, idempotent audit evidence, and
  fail-closed runtime normalization for missing/non-string Munin creation
  timestamps. Independent re-review then found that invalid timestamps were
  quarantined only after their task-derived hashes entered the M5 request;
  candidate construction now quarantines them as `not-checked`, before lookup,
  while the snapshot join keeps the timestamp check as defense in depth.
  Claude Opus returned no review text / an execution error and Fable reported
  its monthly spend limit. Independent Codex approved the exact PR #214 source
  tree and the rebased parity/status head with no findings.
- Validation on the rebased exact head: TypeScript build; focused 3 files / 30
  tests; full suite 109 files / 1,796 tests; both CI shell suites; Bash syntax;
  `git diff --check`; production dependency audit 0 vulnerabilities; GitHub CI
  green on exact PR head.

**Next boundary:** automatic content-blind candidate harvest is live and needs
no Magnus action. New eligible managed-repository tasks can become provisional
only after the owner-wide freshness gate passes. The independent-verifier
packager remains the next required slice before any holdout freeze or Harbor
execution; it must re-query immediately before packaging and again before use.
No Harbor run, model call, learning import, route change, or promotion occurred.

---

**Latest session:** 2026-07-14/15 (Codex) — **durable M5 check-evidence contract merged and live**
**Production/deployed:** `da50c804ae0c92c1ae7f311afd048dec1af80b5b` via merged PR [#210](https://github.com/Magnus-Gille/hugin/pull/210). The matching M5 producer is deployed from gille-inference merge `286f46b4181ccd31a7ebcb8c3e10b6194aaa6d01`.

## Latest — Hugin can safely learn from fully bound M5 agent-check evidence

- Hugin now refuses paid experiment/Harbor starts unless M5 advertises the
  exact `code-loop-pi-2026-07-14-v6` / `pi-bash-events-v3` / schema 3 contract
  and its tool schema contains durable `client_run_id` plus
  `edit_deadline_turn` inputs.
- Ambiguous mutating starts retry only the byte-identical request under the
  same bounded caller ID. Recovered work/result IDs, request fingerprints,
  effective execution, and agent-check evidence are cross-bound before Hugin
  writes an observation. Read-only transport failures are not mislabeled as
  ambiguous mutations.
- Agent-side checks preserve passed/failed/execution-error attempts and keep
  `none`, `unobservable`, and `partial` coverage distinct. A new optional,
  default-off challenger coverage gate counts only fully observed real check
  attempts, so partial event streams cannot manufacture attribution.
- The consumed Harbor Gate D v2 declaration and official no-go result remain
  unchanged. The active runner now requires an explicit fresh reviewed
  declaration and the deployed v6/v3 producer; no model run, Harbor import,
  route change, or promotion occurred in this release.
- Native Codex review found and fixed structural contract-preflight,
  declaration-reuse, and transport-classification gaps. External Claude/Opus
  review was unavailable because execution policy blocks disclosure of private
  repository diffs. Exact-head validation passed GitHub CI, TypeScript build,
  108 test files / 1,778 tests, both shell suites, Python syntax, historical
  JSON parsing, and `git diff --check`.
- Deployment acceptance and independent post-deploy checks passed: exact SHA
  marker, active Hugin service and daily-exam timer, loopback health green with
  queue depth zero, and the v6/v3 contract present in the deployed bundle. The
  first current 48-hour harvest now contains 1 provisional-holdout candidate,
  1 regression candidate, and 20 quarantined candidates.

**Next:** package independent verifiers and complete the content-blind
cross-client exposure lookup (gille-inference, pre-publication issue 257, not carried into the public history) before sealing any daily
candidate as a holdout. Any future model-bearing Harbor campaign needs a new
pre-inference declaration and separate review.

---

**Latest session:** 2026-07-14 (Codex) — **automatic daily-use exam candidate factory live and accepted**
**Production/deployed:** `81624bb6972c902d6c194eb27be36778bfd6dcba` via merged PRs [#207](https://github.com/Magnus-Gille/hugin/pull/207) and [#208](https://github.com/Magnus-Gille/hugin/pull/208).

## Latest — real Hugin code work can feed quarantined Harbor exam candidates

- Successful managed-repository tasks now pin `origin/main` before the agent
  runs, then bind the final commit, changed-file paths, and SHA-256 of the
  binary/no-textconv Git diff into optional `result-structured.repositoryChange`.
  An agent-mutated remote ref therefore cannot redefine the exam's before tree.
- `npm run harvest:daily-exams` performs a read-only, paginated Munin sweep and
  emits a mode-0600, content-blind manifest. It copies neither prompt/answer nor
  diff/file contents and performs no model call, Harbor run, learning import,
  route change, or promotion.
- Candidates are separated into `provisional-holdout` (no Hugin-local M5
  evidence), `regression` (M5 provenance exists), and `quarantine` (missing
  reproducibility/privacy/completion/exposure evidence). Every usable candidate
  still requires an independent verifier; private tasks are quarantined and
  omit repository metadata.
- "No Hugin-local M5 evidence" deliberately does not claim global freshness.
  The owner-side, content-blind cross-client exposure lookup is routed to
  the gille-inference owner (Plane project INFER; the pre-publication issue number was not carried into the public history).
- Documentation: `docs/daily-exam-factory.md`. Validation: TypeScript build;
  focused 4 files / 55 tests; full suite 108 files / 1,768 tests; both exact CI
  shell suites; CLI help; `git diff --check`.
- The first post-deploy sweep correctly exposed that production omits the `tsx`
  dev dependency; sourcing all of `.env` also attempted to execute non-shell
  values. The focused fix moves the CLI under `src/` so `tsc` ships runnable JS,
  adds a sandboxed 05:30 systemd timer with a rolling 48-hour window, and makes
  a content-blind sweep a deployment acceptance gate using `EnvironmentFile=`.
- The corrected deployment passed the real factory gate: 32 tasks inspected,
  complete 48-hour history, all 32 quarantined, zero provisional holdouts and
  zero regressions. Every historical row lacked exact repository-change, GitHub
  PR, and portable repo-context bindings, as expected for tasks completed before
  #207. The private manifest is mode `0600`; the timer is active for 05:30 daily
  with jitter. Future successful managed-repository tasks now collect the exact
  evidence automatically.

**Next:** let the daily harvester accumulate evidence without user work. Build
the independent-verifier packager and complete that exposure lookup (gille-inference, pre-publication issue 257, not carried into the public history) before any
candidate may become a sealed holdout. No Harbor run, learning import, route
change, or promotion is automatic.

---

**Latest session:** 2026-07-14 (Codex) — **fresh four-case Harbor campaign completed; official result no-go**
**Main:** `465ad19e88c2d691447bce1d7644e3340db29515`; runner/declaration PR [#204](https://github.com/Magnus-Gille/hugin/pull/204) and no-go/fix PR [#205](https://github.com/Magnus-Gille/hugin/pull/205) are merged.

## Latest — v2 run preserved as no-go; verifier packaging fixed for next declaration

- The predeclared cases 11–14 ran on exact gille-inference `a9b92211` with
  cases 11/12 held out. Eight new model calls occurred: four host baselines and
  four independent Harbor live samples. A corrected worker invocation recovered
  the original four baseline work IDs through `client-run-id-v1`; it did not
  repeat their inference.
- The M5 owner credential never entered the Docker-socket worker. Magnus
  explicitly approved a temporary split-capability bridge: the host held the
  owner token without Docker access; the worker received a random token limited
  to the eight declared client IDs, unchanged retries, exact caps, and their
  status/result reads. A forbidden tool was rejected. The bridge is stopped,
  its mode-0600 token is deleted, and no listener remains.
- The first worker path used `/output` inside nested Docker and failed before
  every Harbor agent. Re-running with an identical host/container
  `/private/tmp/...` path recovered all baselines for free and completed all
  live trials with zero Harbor exceptions.
- Official result: **no-go**. Host baselines were 3/4 (11 fail; 12–14 pass),
  but replay was 1/4 parity because the generated verifier copied `check.sh`
  without its fresh `check-ts-contract.mjs` dependency. Live-adapter bindings
  completed 4/4; its declared rewards are not adopted because the same verifier
  package was incomplete. No learning import or promotion was attempted.
- A separate no-network, no-credential, no-Docker-socket model-free regrade of
  the exact recorded artifacts reproduced host replay parity 4/4 and graded the
  live artifacts 3/4 (11–13 pass; 14 fail). This diagnoses the packaging bug but
  does **not** supersede the predeclared no-go report.
- The packager now copies every top-level `check-*.mjs` verifier support file,
  binds their hashes into both host and Harbor verifier digests, and restores a
  `/tests/node_modules` link so the ESM helpers resolve pinned TypeScript. An
  end-to-end no-network Harbor replay of the four recorded diffs then produced
  the exact expected 0/1/1/1 rewards, all diff/work IDs matched, and zero
  exceptions or model calls. The content-blind record is
  `docs/research/harbor-gate-d-v2-result-2026-07-14.json`.
- Validation: TypeScript build; focused 3 files / 26 tests; full suite 106 files
  / 1,753 tests; both CI shell suites; JSON parse; importer rejects the official
  no-go report; credential value/name scan clean; bridge/token absent;
  `git diff --check`.

**Next:** add and predeclare genuinely fresh cases before another model-bearing
Harbor run. Do not import the v2 no-go report, reuse these cases as holdouts, or
promote automatically.

---

**Latest session:** 2026-07-14 (Codex) — **Harbor/M5 Linux acceptance completed; go for the offline evaluation lane**
**Main:** `052dd71e94dfedc8561f6be960dc2aa0fada278e`; Harbor pilot PR [#201](https://github.com/Magnus-Gille/hugin/pull/201) and Linux acceptance/preflight PR [#202](https://github.com/Magnus-Gille/hugin/pull/202) are merged.

## Latest — Harbor 0.18.0 proof-of-fit with the existing M5 code_loop

- Added a pinned Harbor 0.18.0 pilot that converts two representative Gate D
  tasks (`01-make-failing-test-pass`, `04-add-cli-flag`) into isolated Harbor
  tasks, calls the existing M5 `code_loop` through a host-side external agent,
  validates effective model/harness/caps with Hugin's existing schema/client,
  collects the edited tree, and grades it in a fresh deterministic verifier
  container. Credentials stay host-side; reports import only content-blind
  metadata.
- Direct M5 baselines both passed the original host Gate D verifier. Corrected
  Harbor replay of those exact diffs passed 2/2 with exact reward and diff-hash
  parity and zero exceptions. Both live Harbor adapter calls completed with the
  pinned `qwen3-coder-next-80b` / `code-loop-pi-2026-07-13-v2` execution
  binding; corrected model-free grading of those live artifacts passed task 01
  and failed task 04 at G3 typecheck (undefined `formatJson`). This is semantic
  sample quality, not an adapter failure.
- The first verifier attempt produced four false zeroes because Harbor's
  separate-verifier `/app` mount hid the image-layer dependency symlink and the
  custom offline image lacked `@types/node`. The task generator now recreates
  that symlink at verifier runtime, pins Node types in the standard image, and
  preflights every custom image before live M5 work. Corrected replay then passed
  2/2. The superseding content-blind record is
  `docs/research/harbor-gate-d-pilot-2026-07-14.json`.
- Claude Code's headless multi-agent review verified one nit: the custom-image
  preflight required container-side Git even though the adapter applies patches
  host-side and the documented offline image correctly omitted Git. The
  requirement was removed, the actual task/verifier tools are now checked, and
  a regression test plus a run against the pinned image passed. Claude refuted
  its only other candidate finding.
- PR #201 passed Claude's headless review plus GitHub CI and was squash-merged
  as `7916a17`. The frozen corpus was then repeated in a disposable Linux ARM64
  Harbor worker against Docker Desktop's LinuxKit daemon with all task, agent,
  and verifier policies set to `no-network` and the standard
  `node:22.17.0-bookworm-slim` image at digest `b04ce4ae...03a0`.
- The Linux run's first host-baseline grade incorrectly linked the laptop
  checkout's Darwin `esbuild`, while Harbor's isolated replay passed 2/2. A
  model-free correction installed dependencies natively, re-applied the same
  recorded diffs, and ran the original verifier: both baselines passed, both
  hashes were unchanged, exact Harbor parity was 2/2, and no M5 calls were
  repeated. The pilot now checks source-local `tsx`/`tsc`, runs a real `esbuild`
  transform, and invokes `tsc --version` as a fail-fast platform check before
  any live M5 call.
- Both independent Linux live-adapter trials passed their separate verifiers,
  all effective model/harness/caps matched, and Harbor reported zero exceptions.
  The superseding content-blind record is
  `docs/research/harbor-gate-d-linux-acceptance-2026-07-14.json`.
- Recommendation is now go only for the explicit offline evaluation/control
  plane. Harbor still does not replace Hugin dispatch, Broker/Munin lifecycle,
  M5 model routing, or the reviewed learning promotion gate. Two tasks prove
  the execution boundary, not a capability rate; expand to a predeclared
  matched corpus before routing conclusions.
- Harbor core and the installed wheel declare Apache-2.0. This local run made no
  Hub upload and Harbor reported $0.00 model API cost; electricity, hardware,
  operator time, Docker licensing, and any optional cloud sandbox/model costs
  remain outside that figure. No public Harbor Hub price schedule was found.
- Security checks found zero M5 credential-prefix matches and zero
  `M5_API_KEY` names in generated task/job outputs. The Gate D source checkout
  remained clean at exact commit `d2d2541dd01519ddf50a9bbba8903d02fcea5284`.
- Validation: Linux corrected baseline 2/2; exact Harbor replay and diff parity
  2/2; Linux live artifacts 2/2; zero infrastructure exceptions; credential
  scan clean; cross-platform preflight reproduced red on Darwin dependencies and
  green after Linux-native `npm ci`; TypeScript build; focused 6 tests; full
  suite 106 files / 1,745 tests; both CI shell suites; JSON parse;
  `git diff --check`.

**Next:** predeclare and run a larger matched Gate D corpus. Connect only
reviewed, content-blind Harbor summaries to Hugin's existing learning
experiment endpoints. Do not deploy Harbor in the dispatcher, publish the
dataset, or enable automatic promotion.

---

**Previous session:** 2026-07-13 (Codex) — **GitHub-independent overnight dev screen completed; evaluator and transport recovery hardened locally**
**Branch/worktree:** `codex/gate-d-prompt-prefix` in `/private/tmp/hugin-gate-d-prompt-prefix`, based on exact `origin/main@d5eb909267111590c7b4b2442794197334fbedb2` (#199). Implementation commits `56ba7b0` (bound prompt prefixes) and `79db404` (durable observation recovery + numeric gate fix), plus the STATUS handoff, were merged as PR [#200](https://github.com/Magnus-Gille/hugin/pull/200) in `71e7963`.

## Latest — development prompt evidence plus two failures converted into harness improvements

- The production-scope experiment `gate-d-edit-deadline-v1-20260713` remains
  safely rejected. Its turn-6 challenger improved edit-start by 11.08% but
  reduced quality/usefulness from 0.9 to 0.8 and increased rescue from 0.1 to
  0.2. The production champion remains unchanged and no promotion was attempted.
- A separate, explicitly non-production experiment,
  `gate-d-typecheck-prompt-dev-v1-20260713` (`scope: m5-code-edit-dev`), screened
  the content-bound pre-finish TypeScript-check prefix on the already observed,
  contaminated ten-case Gate D corpus. All 20 matched
  `qwen3-coder-next-80b` arms completed with independent verification and
  mechanical ratings. Challenger quality/usefulness was 10/10 versus champion
  9/10; mean latency was 22,863.0 versus 36,969.9 ms and edit-start was 12,472.1
  versus 15,801.9 ms. This is candidate-screening evidence only and must never
  drive production promotion.
- Hugin nevertheless recorded that dev experiment as `rejected`: exact +0.10
  quality became `0.09999999999999998` under IEEE-754 and missed the configured
  `0.1` threshold. Local commit `79db404` makes all evaluator boundary
  comparisons tolerant only to a handful of machine epsilons and adds both an
  exact-boundary promotion regression and a materially-below-threshold negative
  regression. The already terminal dev experiment was not rewritten or promoted.
- The lone champion failure (sample 09) exhausted the turn cap and left the word
  `widget` in a comment; Gate D's structural oracle correctly rejected it. The
  prompt asked for TypeScript verification, so this win does not prove the
  prefix caused the improvement. In the decisive results M5 reported
  `check.ran:false` even when the agent summary claimed TypeScript/tests passed;
  Hugin currently cannot prove which agent-side check command actually ran.
  Fresh unseen cases from the gille-inference work (pre-publication issue 250, not carried into the public history) and content-blind agent tool/check
  execution telemetry are required before causal or promotion claims.
- Two real transport failures sharpened the runner. An M5 start response was
  lost after the work had completed; the job was identified as
  `cl-20260713-33167799`, independently reverified, and recorded exactly once.
  A later Broker observation response timed out after the final observation had
  committed; durable status showed all 20 observations. `79db404` now reconciles
  ambiguous observation writes by exact `run_id` + evidence before retrying and
  marks mutating M5 transport failures as ambiguous. Because M5 start has no
  client idempotency key/request fingerprint, the runner now stops with the
  bound experiment run ID and explicitly forbids a blind rerun.
- Prompt support in `56ba7b0` remains intact: local-only per-arm
  `prompt_prefix_file`, exact prompt-byte SHA-256 binding, unchanged passthrough
  compatibility, and fail-closed tamper detection. Dev artifacts are under
  `/tmp/gate-d-typecheck-prompt-dev-v1/` while that temporary directory exists.
- Final local verification: TypeScript build, manifest dry-run with exact corpus
  `341cebdb...e8b3b`, `git diff --check`, focused recovery/evaluator/client tests,
  and the full suite (105 files / 1,739 tests) pass. Production remains exact
  `d5eb909267111590c7b4b2442794197334fbedb2`. GitHub authentication is healthy;
  draft PR #200 is open and its initial CI run is in progress. No merge, deploy,
  or production champion mutation occurred.

**Next:** (1) let draft PR #200 complete CI and obtain independent review; (2)
have the gille-inference owner land #250's fresh, model-unseen deterministic
cases; (3) add M5-side idempotent `client_run_id` + request binding and
content-blind agent check-execution telemetry in the owning repo; (4) after
both owning-repo changes merge, predeclare fresh holdouts, regenerate/dry-run a
prompt-only manifest, and run a production-scope experiment exactly once. Keep
the current champion unless every strict gate passes on uncontaminated evidence.

---

**Previous session:** 2026-07-13 (Codex) — **legacy auth-expiry alert lifecycle migration merged as PR #198 (`6c8428c`)**
**Branch:** `codex/hugin-auth-alert-migration` from exact `origin/main@8b444adc3996a0e01095b5dc381a6ed9646de20c`.

## Latest — reconcile pre-resolution expiry alerts without weakening auth evidence

- Production showed a pre-#197 split-brain state: the persisted producer state
  was `{lastAuth:"ok",expiryWarned:false}`, while Heimdall still held the active
  `hugin-claude-auth-expiry` dedup from 2026-07-03. #197 could resolve that key
  only when `expiryWarned` was true, so fresh refresh-token
  `expiryEvidence:"not-applicable"` could not reconcile the external stale alert.
- `AuthAlarmState` now persists an expiry-alert lifecycle generation. A missing
  Munin entry starts at the current generation and sends nothing; only an
  existing pre-generation state hydrates as legacy. The next positively safe
  expiry reading (`not-applicable`, or a known expiry beyond the warning window)
  sends one idempotent resolved envelope even when the legacy boolean is false.
- Unknown evidence and a known already-past expiry remain fail-open and do not
  migrate state. A new firing warning can establish current lifecycle ownership;
  an already-active legacy warning does not advance ownership without an
  external transition.
- The existing delivery gate remains load-bearing: a legacy resolution advances
  and persists the generation only after Ratatoskr returns 2xx. Skipped/failed
  resolutions leave the old state for an idempotent retry. No credential probe,
  auth classification, transport timeout, or authorization behavior changed.
- Validation: red/green focused suite (23 auth-alarm tests), TypeScript build,
  standalone Gate D runner typecheck, full suite (103 files / 1,729 tests), both
  CI shell suites, Bash/Node syntax, error-severity shellcheck, `git diff --check`,
  and full plus production-only npm audit (0 vulnerabilities). Default shellcheck
  still reports only pre-existing warning/info findings in untouched scripts.

**Next:** parent agent reviews the clean local commit, publishes it as a PR,
merges only with green CI, then deploys from an exact merged worktree and verifies
that the producer-owned resolved envelope naturally clears the stale Heimdall
dedup. No push, PR, deploy, alert send, Munin write, or other live mutation
occurred in this implementation session.

---

**Previous session:** 2026-07-13 (Codex) — **general hardening implementation complete locally; awaiting parent review/publish/deploy**
**Branch:** `codex/hugin-hardening-20260713` rebased onto `origin/main@bb66fcd` (includes merged starvation/pagination fix #193 and continuous M5 harness #196).

## Latest — bounded operations, honest alert lifecycle, and Daily Analysis reliability

- Recovery/control scans now paginate past Munin's 50-row cap under a 200-entry
  per-pass budget and retain a timestamp continuation so repeated sweeps rotate
  through old work. Canonical Broker history is capped at 1,000 candidates per
  discovery channel, reads status with concurrency 25, and reports truncation.
- `Working dir` now uses the same normalized `/home/magnus` path guard as
  `Context`; task timeout/output-token/env settings and context ref/character
  fan-out have hard ceilings.
- Daily Analysis no longer sends raw 24-hour JSONL to the Pi model. A streaming
  deterministic pre-aggregation keeps the evidence below 5,000 characters even
  for the 2,000-row regression fixture, and the existing Ollama task is capped
  at 192 output tokens. Malformed/non-object journal rows and invalid, negative,
  or overflowing duration/cost samples are ignored without aborting or emitting
  misleading JSON `null` aggregates. Production evidence motivating this:
  2026-07-13 had 116 rows / 46,091 prompt characters and timed out before output;
  2026-07-12 also timed out at 5,675 prompt characters while streaming an
  overlong answer.
- Ratatoskr/Heimdall alert lifecycle now resolves the existing exact dedup keys:
  confirmed auth recovery resolves `hugin-claude-auth`; expiry resolves only on
  known-safe expiry or refresh-token N/A evidence (never unknown null); version
  drift resolves only from persisted prior-process firing state after a fresh
  startup baseline. Resolution state commits only after Ratatoskr delivery; the
  drift path additionally retries until state persistence succeeds.
- Heimdall usefulness was checked against the live descriptor: Tasks and Task
  history remain the concrete operational views; capability evidence discloses
  verified n and omitted rows; the trial gate shows targets/state/notes; route
  policy is explicitly warn/shadow; uninstrumented metrics say so. No Hugin view
  should be removed. The misleading relative descriptor links to `/health` and
  `/heimdall.json` were removed because Heimdall resolved them against itself;
  the unambiguous repository link remains. Resolution events prevent stale
  auth/drift incidents from degrading that at-a-glance signal.
- Compatible lockfile updates clear Hono, qs, Vitest/Vite, and esbuild advisories.
  Final validation after rebasing onto `bb66fcd`: clean `npm ci`; TypeScript
  build; standalone Gate D runner typecheck; 103 files / 1,721 tests; both CI
  shell suites; Bash/Node syntax; `git diff --check`; and full plus
  production-only `npm audit` (0 vulnerabilities).

**Next:** parent agent publishes the local commit as a PR, obtains independent
review, merges only with green CI, deploys from clean `main`, and verifies Pi
health plus alert-resolution delivery. No live alerts, Munin writes, deploy, or
production mutation occurred in this implementation session.

---

**Previous session (2026-07-13, Codex) — continuous Hugin/M5 improvement loop + Gate D adapter,
merged as [#196](https://github.com/Magnus-Gille/hugin/pull/196) in `bb66fcd`.** Implementation
commit `916b689` was originally reconciled with `origin/main@8b1bfdd`; it was not deployed during
that session.

Hugin now has a durable, principal-isolated champion/challenger experiment ledger under
`experiments/hugin/*`, exposed through five authenticated Broker/MCP operations: create, observe,
rate, status, and explicit reviewed promotion. Automated observations may be enriched exactly once
from `unrated` to a human/downstream product outcome; existing ratings cannot be overwritten.
Experiments are content-blind but version logging, test
harness/corpus/oracle/holdout, agent prompt, agent harness/budgets, model identity/configuration,
and routing. Hugin recomputes configuration fingerprints and permits exactly one changed semantic
axis per iteration. Evidence is idempotent, configuration-bound, matched by sample, and records
independent verification, product usefulness, latency/cost/review time, time-to-edit,
inspect/edit/check timing, test state, and failure signals.

The pure evaluator requires matched/holdout evidence, independent-verifier and product-rating
coverage, and paired scalar measurements. It rejects correctness/usefulness/rescue/infra/latency/
cost regressions; a challenger must also clear its predeclared primary-improvement threshold.
Judge-only evidence never counts as verified. A reviewed promotion advances a CAS-guarded per-scope
champion pointer with an applied repo/config ref; future experiments must start from that exact
fingerprint, and crash recovery handles a pointer write that lands before the experiment-state
write. Heimdall now shows experiment state, sample maturity, normalized primary improvement, and
the evidence-derived next action. Full design: `docs/continuous-learning-loop.md`.

The Hugin-side M5 adapter/client and resumable `scripts/run-m5-code-loop-experiment.ts` runner are
also present. The runner hashes every Gate D task/verifier asset, refuses config-fingerprint drift,
requires M5 to report effective model/harness/caps, counterbalances arm order, applies each returned
diff to a pristine local seed, runs Gate D's hidden-oracle/typecheck/anti-cheat `check.sh`, and sends
only content-blind evidence to Hugin. Old M5 results remain recordable but edit timing stays
explicitly unmeasured.

Correction discovered during live preparation: there is no Wave 5 code-loop corpus, and
the pre-publication gille-inference issue once cited for it was an unrelated chat-replay issue. The reproducible matched corpus is the
existing ten-case Gate D battery. The owning M5 work (phase telemetry, immutable effective-execution
metadata, and optional edit-deadline policy) is filed against gille-inference (pre-publication issue 247) and added to the
Grimnir Roadmap with the exact wire contract.

The first live Gate D run remains blocked on that gille-inference work (pre-publication issue 247) and an owner key provisioned through `m5-auth`;
neither boundary was bypassed. After those prerequisites and Hugin deployment, dry-run the ten-case
Gate D manifest with two holdouts, then compare the current 13-turn champion against the identical
turn-6 edit-deadline challenger. Keep the champion unless every protected paired gate passes.

---

**Latest session:** 2026-07-13 (Claude) — **M5-harvest campaign (`m5h-2026-07`): 9 tickets, 10 PRs, ~92 graded delegations, shadow lane live**
**Branch:** `main` @ `977e851` + this handoff; hugin deployed to Pi (health `ok`, polling, queue 0).

## Latest — M5-harvest campaign (2026-07-12/13)

**Goal:** solve real tickets slowly while routing every bounded sub-task through the graded broker
loop (`hugin_submit` → `await` → self-verify → `hugin_rate`), to harvest per-task-type evidence of
what the M5 can actually do. Vehicle: ticket-fleet headless sessions (one worktree per ticket, cap
2–3), broker-only delegation (`mcp__m5__ask` deliberately NOT allowlisted — it has no rating path).
New fleet scripts: `~/.claude/skills/ticket-fleet/scripts/{run,continue}-ticket-broker.sh`.

**Shipped (all Codex/Sol cross-reviewed, all merged):** #179 (deploy-pi warning #153), #180
(version-drift #123), #182 (hugin_list crowd-out #181), #185 (verifier-or-rubric warning #184);
gille-inference pre-publication PRs (numbers not carried into the public history): id-addressable ledger, three bug fixes,
ledger evidence honesty, shadow lane (by Codex) and taxonomy.

**Harvest results (66-leaf two-plane join, ledger × product ratings):**
- `mellum` did 52 leaves (30 verified pass, 1 fail, 21 unverified); `qwen3-coder-next-80b` did all 6
  `rewrite` leaves; 8 leaves were frontier-escalated.
- Reliable: `extract` (9/9 pass), `data-transform`, `claim-verify`, `unit-test-gen`.
- Weak: `qa-factual`/`classify` produce *confident* wrong answers; `rewrite` always needs editing
  (and it already runs on the 80b — that is a model ceiling, not a routing gap).
- **45% of non-escalated leaves landed `unverified`** because acceptance defaulted to `l1_review`.
  Attaching mechanical verifiers is the single biggest evidence lever → that is what #184/#185 and
  the wave-3 appendix rules address.
- M5's verifiers check *format, not truth* → capability-plane inflation on judgment types
  (gi#233/#237 now label verifier kind and surface `unverifiedShare`/`formatOnlyShare`).

**Shadow lane is LIVE (gi#234/#238):** deployed to the M5 and enabled with
`HOMESERVER_SHADOW_LANE=on`, `HOMESERVER_SHADOW_LANE_TASK_TYPES=code-review`. Proven end to end:
6 shadow rows in the first hour, including the **first graded local code-review evidence**
(`mellum`, pass, score 1, via a `containsAll` verifier). Escalated tasks WITHOUT a verifier produce
*ungraded* shadow rows — so code-review delegations should always carry one.

**Bugs the campaign found in its own infrastructure:** #181 (list crowd-out — caused by the
campaign's own rating writes; fixed+deployed), #183 (Munin pagination ceiling; Sol's two failure
scenarios recorded as acceptance criteria), #187 (deploy symlink incident; fixed via #189),
**#190 (NEW, open — dispatcher claim order starves older pending tasks under fleet load; a smoke
task starved 17 min behind 12+ younger claims)**, #191 (mirror `draft`/`conversation` task types).

**Coordination note:** Codex worked the same backlog in parallel and both agents solved #187
independently (#188 vs #189). #189 merged; the fleet's #188 was correctly closed as superseded.
**Lane assignment between Codex and the fleet is an open question for Magnus.**

**Next:** (1) settle Codex-vs-fleet lanes; (2) redeploy the gateway for #242, then land #191;
(3) fix #190; (4) wave 5 — gi#201 prompt is ready and unstarted; steer future waves at the 9 empty
taxonomy cells (`sql`, `translate`, `reason-math`, `reason-hard`, `plan-decompose`, `triage`,
`memory-decision`, `research-plan`, `gap-check`) and at the M5 **harness** lane (`pi`/opencode/
`code_loop`), which this campaign never exercised — all 66 leaves were one-shot completions.

---

**Previous session:** 2026-07-12 (Codex: deploy source hardening, issue #187)
**Branch:** `codex/hugin-187-node-modules-symlink` from `main@565f9e6`; merged as `977e851`.

## Latest — `node_modules` worktree symlinks rejected before deploy mutation (#187)

- `scripts/deploy-pi.sh` now fails before build, rsync, or SSH when the local
  `node_modules` entry is a symlink, with remediation to replace it with worktree-local
  dependencies via `npm ci`.
- Rsync now excludes both the `node_modules` entry and `node_modules/` contents. This is
  defence in depth against the incident where a worktree symlink bypassed the trailing-slash
  exclusion and rsync partially deleted the Pi dependency tree before exiting 23.
- New `scripts/deploy-pi.test.sh`, wired into CI, proves the preflight invokes none of npm,
  rsync, or SSH for a symlinked source; checks all prior deployment exclusions remain; and
  uses real local rsync to prove a source symlink cannot replace or delete a destination's
  real dependency directory.
- Validation: red/green shell regression, Bash syntax checks, TypeScript build, full suite
  (97 files / 1,657 tests), both shell test suites, and `git diff --check` are green.
- No production action was taken. After review/merge, deploy from a clean `main` checkout with
  real local dependencies using `./scripts/deploy-pi.sh`, then verify the user service is
  active/enabled and Pi loopback `/health` reports `status:"ok"`, `polling:true`, queue depth 0.
  Rollback is `git revert` of the merged #187 commit followed by the same deploy; the change has
  no data migration or configuration impact.

**Next:** independent PR review, green GitHub CI, merge, then deploy and verify from clean `main`.

**Last session:** 2026-07-12 (Claude) — M5 provenance (#163) + learning-loop health panel (#164)
**Branch:** `main` @ `287d473`; deployed to Hugin-Munin on 2026-07-12, health `ok` / `polling:true` / queue 0.

## Latest — M5 provenance + learning-loop health (#163, #164 — 2026-07-12)

Both merged and deployed. Both Codex-reviewed (`gpt-5.6-sol`, high effort); every finding fixed
before merge. Final suite 95 files / 1,612 tests, `tsc` clean, CI green.

### #163 — M5 execution provenance (PR [#176](https://github.com/Magnus-Gille/hugin/pull/176) → `1dd4e7e`)

Hugin delegates to M5 from two places. The direct executor carried a partial trace; the
**orchestrator fan-out worker parsed a few fields and then dropped every one of them** — a fanout
leaf could not be traced to the node/model/verifier that produced it. (The existing test even
stubbed a `ledgerId` and never asserted it survived, so the drop was invisible to CI.)

- New `src/m5-provenance.ts` — the ONE sanitizer of the untrusted `/delegate` response, shared by
  both M5 call sites. Validates enums/bounds, drops out-of-contract values, never throws.
- Provenance now flows into `orchestratorOutcomes[].delegation` on **every** post-JSON branch (a
  failed leaf is when the ledger row is most needed), and `runtimeMetadata.delegation` is widened
  with what neither path captured: verifier identity, delegate-policy mode/action/reason,
  `priceCatalogVersion`, `costTraceId`, `formatRetried`.
- **Latent bug fixed:** `buildStructuredTaskResult` calls Zod `.parse()` (throws) and
  `delegation.score` was `z.number()` — a non-numeric gateway `score` would have sunk the
  `result-structured` write of a successful, PAID run.
- Codex found 3 mediums, all real, all fixed: `Number.isInteger` vs zod 4's `.int()` (verified
  empirically — `Number.isInteger(2**53)` is `true` but `.int()` rejects it, so an unsafe-integer
  token count reached a `.parse()` that throws); out-of-scale `score` retained as valid (M5's real
  scale confirmed from its live ledger: `0, 0.2, 0.7, 1, null`); provenance lost on the
  response-validation failure branch.

**⚠️ #163 is REOPENED — its last hop is blocked on M5.** The acceptance asks that an operator
retrieve the M5 evidence row *by* the stored `ledgerId`. **M5's API cannot do that:** `GET /ledger`
`recent[]` rows carry **no id field at all**, `?id=` / `?delegationId=` are accepted (HTTP 200) but
**silently ignored**, and there is no `GET /ledger/:id` (404). Joining by id would need exactly the
timestamp archaeology #163 exists to eliminate. Hugin's half is done and live-verified (the join key
is durably stored). Filed against gille-inference as a pre-publication issue whose number was not carried into the public history (follow it in Plane project INFER);
close #163 when that lands and the by-id join can be demonstrated end to end.

### #164 — Learning-loop health panel (PR [#178](https://github.com/Magnus-Gille/hugin/pull/178) → `287d473`)

> PR #177 was the original; GitHub auto-closed it when its stacked base (`feat/163-m5-provenance`)
> was deleted on merge. #178 is the same commits rebased onto `main`, suite re-verified after rebase.

Auditing the data first showed the panel *alone* would have rendered "not instrumented" for the
criterion that matters most — so this instruments it too (Magnus approved the wider scope).

- **Durable-handoff instrumentation** (`src/broker/await-observation.ts`): `/v1/delegate/await` only
  ever READ state, so nothing recorded whether a result outlived the session that asked for it.
  `durableHandoff` = a **completed** result collected by a **different `orchestrator_session_id`**
  than submitted it. Documented as a **proxy that errs in BOTH directions** (the id is
  client-asserted and minted per MCP *process*, so an MCP restart inside a live session also trips
  it) — never presented as a measurement of session closure. Recorded fire-and-forget, CAS-guarded,
  and only when the evidence actually changes.
- **The panel** (`learning-loop-health.ts` pure + `learning-loop-collector.ts` IO): two evidence
  planes, deliberately NOT collapsed into one verdict — M5 capability (read from M5's ledger; M5
  stays the sole capability authority) and Hugin product (the #165 gate). Emitted as Heimdall
  **typed panels** (`stat`/`table`/`status`), which render with **zero Heimdall code** — so this is
  Hugin-only, no cross-repo ticket. (The `plugin`/`view` path would have needed a heimdall renderer.)
- **Honesty rules enforced in code + tests:** no percentage without an `n`; an unmeasured metric
  reports `not-instrumented`, never a flattering zero; infra errors excluded from quality rates; a
  capped table discloses what it dropped.

**Two bugs a green test suite completely hid** — both found by checking reality, not the schema:

1. **Production Munin:** the sole existing broker task predates PR #173 and lost its
   `broker:mcp-v2` status tag. Keying the corpus walk off that tag reported **0 tasks against a
   Munin holding 1** — under-counting the very trial the panel measures. Broker tasks are now
   identified by their embedded **envelope**, which was never dropped.
2. **Heimdall's normalizer** (`heimdall src/contract/panel-data.js`) keeps only rows passing
   `isObj = ... && !Array.isArray(v)` and **silently drops the rest**. Rows were `string[][]`, so
   **both tables would have rendered EMPTY on the real dashboard** while every test passed. Now
   objects keyed by column, with a test replicating Heimdall's exact rule. Live: 16/16 and 7/7 rows
   survive (previously 0/16, 0/7).

Codex found 9 mediums + 1 low, several attacking the PR's own honesty thesis — all fixed: a failed
corpus read rendering as a **measured zero**; a `partial` the human *discarded* counting as "useful
completion"; useful-completion readable as "met, 100%" from 1 rated pass out of 10 unrated (now
requires ≥50% rating coverage); `deriveRoutePolicy` asserting causation from any verified sample
anywhere (now requires evidence for that exact model × task-type); no CAS on the observation write
(a stale writer could permanently erase a proven handoff); unbounded fire-and-forget pile-up under
polling; `/heimdall.json` awaiting a cold corpus walk (~a minute — enough to blank Hugin's Heimdall
page, the #135 regression, with no exception thrown → now synchronous stale-while-revalidate);
unvalidated ledger counters yielding a false 100%.

### Deploy verification (2026-07-12)

`./scripts/deploy-pi.sh` → `hugin.service` active/enabled on huginmunin, `/health` `status:"ok"`,
`polling:true`, `queue_depth:0`, M5 delegate executor enabled, Broker on `100.97.117.37:3035`.
Panels verified live end-to-end: served from the Pi's `/heimdall.json` (16/16 + 7/7 rows survive
normalization) and **rendering real values on Heimdall's `/services/hugin`** page. Cold start
correctly showed `—`/"unavailable" rather than a fabricated zero, then populated after the
background refresh.

### ⚠️ What the panel says — the finding that matters

The capability plane is genuinely learning (`source-distill`/Mellum **698/698 verified at 71%**,
`classify`/mellum 12/12, `delegate-local`). The **product** plane — the one that decides Hugin's
fate on **2026-08-22** — is nearly empty:

| Criterion | Observed | Target | State |
|---|---|---|---|
| Completed broker tasks | 1 | 10 | not-met |
| Independent producers | 1 | 2 | not-met |
| Useful completion | 100% (n=1) | 70% | met |
| Collected by a later MCP process | 0 | 5 | not-met |
| Human rescue / redo | 0 | — | informational |
| Maintenance time | not measured | <2h | not-instrumented |
| Incidents | not measured | 0 | not-instrumented |

Route policy: still **shadow** — no route has changed because of evidence.

**On current evidence the #165 trial is not on track to be decidable.** It needs ≥10 completed broker
tasks from ≥2 independent producers, and tasks **must be rated with `hugin_rate`** — without ratings
the useful-completion gate reads `not-instrumented`, and it now refuses to declare "met" from thin
coverage (<50% of completed tasks rated). Backfilling volume without ratings would move exactly one row.

**Next session (agreed with Magnus): populate the trial database with more useful information.**

## Previous — canonical durable MCP→Hugin→M5 lifecycle (#167, 2026-07-11)

Issue [#167](https://github.com/Magnus-Gille/hugin/issues/167) is implemented,
reviewed, merged, deployed, and proven against the live production path.

- PR [#169](https://github.com/Magnus-Gille/hugin/pull/169) replaced the ordinary
  MCP delegation path with a canonical Munin-backed Hugin task lifecycle. Hugin owns
  intake, durable idempotency, macro placement, recovery, delivery, and product feedback;
  it makes exactly one bounded M5 `/delegate` call, while M5 remains the sole capability
  router and ledger authority. The legacy orch-v1 worker/reconciler no longer starts and
  its journal is read-only for historical compatibility.
- The v2 envelope has fail-closed defaults and bounds: internal sensitivity, M5-only
  destination, no tools, one attempt, zero external spend, durable Munin delivery,
  return-to-L1 review, 300 s default / 900 s maximum timeout, and 4,096 default /
  32,768 maximum output tokens. Broker authentication isolates principal task/result,
  list, await, rate, and idempotency state.
- Production enablement exposed the authenticated Broker only on the Pi's tailnet address.
  PRs [#170](https://github.com/Magnus-Gille/hugin/pull/170),
  [#171](https://github.com/Magnus-Gille/hugin/pull/171), and
  [#172](https://github.com/Magnus-Gille/hugin/pull/172) hardened credential reuse,
  tailnet health verification, and port persistence. Final allocation is Hugin Broker
  `100.97.117.37:3035`; Heimdall remains on 3033 and Ratatoskr on 3034.
- Live task `mcp-m5-fd095190fd5074ac89dea1c2` returned exactly
  `HUGIN167_LIVE_OK` through model `mellum`, outcome `pass`, score `1`, and M5 ledger ID
  `1cf65112-da3d-4ad2-9e6e-2855d5a2ad63`. Hugin was restarted immediately after submit;
  resubmitting the same principal + idempotency key with a rotated session returned the
  original task ID and original receipt timestamp with `reused_idempotency:true`.
- The restart exposed one final lifecycle seam: terminal status normalization had dropped
  `broker:mcp-v2`, so `hugin_await` returned 404 even though the result was durable. PR
  [#173](https://github.com/Magnus-Gille/hugin/pull/173) centralized persistent identity
  tags across claim, renewal, and terminal transitions and safely recognizes canonical
  pre-fix envelopes. After deployment, awaiting that same old task returned the complete
  structured result and preserved ledger ID. Its Hugin product rating is stored separately
  as `pass` / `accepted_unchanged`; it does not modify M5 capability evidence.
- Native Codex review findings were fixed before merge. Final validation: TypeScript build,
  `git diff --check`, GitHub CI, and the full suite (91 files / 1,538 tests) are green.
  Local M5 dogfood was advisory: root output was rated `partial`; subagent output was rated
  `wrong` and discarded. Final quality remained with the implementing/reviewing agents.

**Next:** exercise this ordinary Broker path during the #165 role-validation trial and
measure whether it reduces L1 attention. Feature expansion remains frozen except reliability
and security fixes. For future side-effecting destinations, add an execution-receipt protocol:
persistent intake idempotency prevents duplicate task creation, but cannot by itself prove
exactly-once external effects across a crash after an effect and before its receipt is stored.

**Close audit:** the main checkout is clean and synchronized. Clean, squash-merged PR worktrees
were intentionally retained pending explicit cleanup at `/private/tmp/hugin-167-durable-m5`,
`/private/tmp/hugin-169-enable-hardening`, `/private/tmp/hugin-170-broker-port`,
`/private/tmp/hugin-171-broker-port`, and `/private/tmp/hugin-172-preserve-tags`.

## Latest — truthful MCP Broker routing + roadmap reset (#168, 2026-07-11)

PR [#168](https://github.com/Magnus-Gille/hugin/pull/168) closed the defect where
the MCP Broker advertised and accepted aliases that no worker could drain.

- Added one executor-capability truth shared by submission, `/models`, and the
  worker. `large-reasoning` is executable only when the OpenRouter worker is
  configured; `tiny`, `medium`, and `pi-large-coder` remain historical protocol
  aliases but are rejected before idempotency reservation or durable writes.
- `/v1/delegate/models` now returns only enabled aliases and their backing
  runtime rows. hugin-mcp builds its submit enum from that live response and
  disables submission if discovery fails or returns no enabled executor.
- Alias-map version skew is rejected explicitly. Historical envelopes and
  journal rows remain parseable.
- Native Codex review found no blocking defects and strengthened the test that
  proves rejected aliases consume neither journal state nor the idempotency key.
  Claude review was intentionally skipped because it was unavailable. Full
  suite: 91 files / 1518 tests green; TypeScript build and CI green.

Roadmap reconciliation completed alongside the PR:

- Added #163 provenance, #164 learning-loop health, #165 role-validation trial,
  #166 truthful Broker routing, and #167 canonical durable Hugin→M5 leaf.
- Closed solved/superseded #147, #138, #141, and #84.
- Transferred cross-repo ownership: Hugin #98 → Grimnir #77, #117 → Grimnir
  #78, and #162 → claude-config #2.
- Corrected closed #38 and #129 to Done; removed optional #153 deploy hygiene
  from the active Roadmap while leaving the issue open.

**Next:** implement #167 as the architectural seam, with #163 provenance in the
same or immediately following slice. Keep the mini-Conductor and skill lane
frozen while #165 gathers evidence through 2026-08-22.

## Latest — Reviewed Orin macro route (#160, 2026-07-10)

PR [#161](https://github.com/Magnus-Gille/hugin/pull/161) merged as `cbb1f13` and deployed to
Hugin-Munin. The user-level service is active/enabled; loopback `/health` reports `status:"ok"`,
`polling:true`, and `queue_depth:0`.

Implemented a narrow Hugin-owned macro route for the M5 gateway's deployed Orin node.

- Only `homeserver` orchestrator worker leaves with planner task types `classify` or `extract`
  route explicitly to `nodeId:"orin"` and `qwen2.5-coder:3b`. `private`, broad, and
  unclassified leaves retain their configured worker route.
- Owner/evidenced leaves use `/delegate` with the explicit node and task type; raw
  OpenAI-compatible homeserver chat now also forwards `node:"orin"` for non-verified callers.
- A gateway `502`, `503`, or `504` triggers exactly one bounded re-route to the configured
  M5 worker model. The selected/effective node and fallback reason are present in worker logs
  and `result-structured.orchestratorOutcomes`; request content is never logged as routing data.
- Validation: focused route/executor/engine tests, `npm run build`, `git diff --check`, native
  Codex review (no findings), and GitHub CI `build-test` are green. The full local suite was
  green with loopback access.

**Next:** run a real public/internal classify or extract task against the Pi to confirm the M5
ledger reports `node_id='orin'` and capture verifier-backed evidence before broadening the lane.

## Latest — M5 `/delegate` orchestrator worker lane (#154, 2026-07-08)

PR [#156](https://github.com/Magnus-Gille/hugin/pull/156) merged to `main` as
`c30b76f`. It routes orchestrator `homeserver` **worker** leaves through the M5
gateway `/delegate` endpoint while preserving raw homeserver chat for direct executor
calls and non-worker roles.

- **Code shape:** `createWorkerExecutor("homeserver", { role: "worker" })` now returns
  `HomeserverDelegateWorkerExecutor`; plain `createWorkerExecutor("homeserver")` remains
  `DirectModelExecutor` and still posts to `/v1/chat/completions`.
- **Attribution plumbing:** planner-emitted `subtask.taskType` is forwarded to worker
  invocations; `/delegate` receives `taskType`, `modelId`, `maxTokens`, optional
  `verifier`/`responseFormat`, optional `premiumBaselineModelId`, and `delegatorModelId`.
  `HUGIN_ORCH_DELEGATOR_MODEL_ID` configures the actual outer/cloud conductor; fallback
  for homeserver worker leaves is the planner role model. Compatibility alias:
  `HUGIN_ORCH_DELEGATOR_MODEL`.
- **Validation:** focused orchestrator tests passed (`208` tests), full suite passed
  (`89` files / `1456` tests), `npm run build` passed, GitHub CI `build-test` passed.
  Live M5 dogfood exercised the new executor against `/delegate` with model `mellum`,
  taskType `qa-factual`, verifier `answerIs`, and delegatorModelId `openai/gpt-5.5`;
  it returned exactly `HUGIN154_OK`, token counts, and `costUsd:0`. M5
  `qwen3-coder-next-80b` also reviewed the bounded diff; reported findings were checked
  and did not require code changes beyond already-added docs clarity.
- **Production deploy:** `./scripts/deploy-pi.sh` deployed `main@c30b76f` to
  huginmunin, rebuilt locally, synced the Pi checkout, restarted `hugin.service`, and
  health verified over Pi loopback (`status:"ok"`, `polling:true`, queue depth `0`).
  User service is `active` and `enabled`.
- **Cron:** deploy reinstalled the daily CLI-update cron; remote crontab includes
  `0 4 * * * /home/magnus/repos/hugin/scripts/update-cli.sh 2>&1 | logger -t hugin-update`.

### Pending / next

- The deploy warning remains non-fatal: `~/repos/claude-config` is still missing on the Pi,
  so the claude-config bootstrap step warns during deploy.
- Direct laptop curl to `100.97.117.37:3032` failed because this service advertises/binds
  health on `127.0.0.1`; verify health with `ssh huginmunin.local 'curl -fsS
  http://127.0.0.1:3032/health'`.
- If a future task needs raw `/v1/chat/completions` specifically for orchestrator worker
  leaves, add an explicit worker path/provider switch; today `homeserver` worker means
  ledgered `/delegate` by design.

## Latest — OpenCode harness adapter spike (2026-07-08)

PR #155 merged to `main` as `8d3423e`. It added an explicit `Runtime: opencode` lane for the
Grimnir agent-harness decoupling track. The lane
uses a temporary OpenCode config pointed at the M5/OpenAI-compatible gateway, runs
`opencode run --format json`, captures normalized tool/test/diff events, and removes the temp config
directory after execution.

- **Runtime shape:** registry entry `opencode-m5`, explicit-only (`autoEligible:false`), harness
  family, local egress, capped at `internal` sensitivity for now.
- **Permissions:** `read-only` maps to OpenCode `plan` with `edit`/`bash` denied; `Capabilities:
  code` + `Permission profile: trusted-code` maps to `build` with `edit`/`bash` allowed.
- **Config:** defaults to `HOMESERVER_GATEWAY_URL` + `HOMESERVER_GATEWAY_API_KEY`, with
  `HUGIN_OPENCODE_*` overrides for base URL, key, provider id, default model, and executable path.
- **Tests:** focused executor tests use a fake `opencode` binary to prove temp config/env/cleanup and
  JSONL event normalization without spending M5 tokens. Local `npm run build`, focused runtime tests,
  `npm test`, and `git diff --check` passed. M5 advisory review reported no blocking issues.
- **Production deploy:** Grimnir registry deploy completed for `hugin`; remote
  `/home/magnus/repos/hugin/.deployed-commit` is `68dcc97f4bf035b14237dfdf763987ff8cbc659d`,
  `hugin.service` is active, and `/health` reports `polling:true`, `queue_depth:0`, and M5
  gateway host `100.76.72.59` in the egress allowlist.
- **Live validation:** installed `opencode-ai@1.3.3` into `/home/magnus/.npm-global/bin` on
  huginmunin, restarted Hugin, then submitted `tasks/20260708-123853-opencode-live`.
  Result: completed in 64s, executor `opencode`, source `opencode-json`, model
  `m5/qwen3-coder-next-80b`, agent `build`, permission profile `trusted-code`, 7 tool calls,
  changed `/home/magnus/scratch/20260708-123853-opencode-live/math.js`, ran `npm test`, and
  produced `ok`.
- **Unit metadata reconciliation:** the earlier suspected deploy miss was a scope-check error, not a
  deploy-script failure. Grimnir's registry declares `hugin-daily-analysis.timer` without
  `scope:"user"`, so it defaults to the system manager; the companion service itself runs as
  `User=magnus`. The selective deploy had already installed and enabled the system timer under
  `/etc/systemd/system` at 14:36. The later manual user-manager "repair" created a duplicate user
  timer at 14:42; that duplicate has been removed. Current live state: system timer `active` /
  `enabled`, user timer `inactive` / `not-found`, next system run `2026-07-09 07:02:47 CEST`.

### Pending / next

- No deploy-script fix is required for `hugin-daily-analysis.timer`; keep checking the scope from
  `services.json` before interpreting a missing unit in one systemd manager as drift.
- Keep Claude as fallback until OpenCode has production traces plus Verdandi/audit identity coverage.

## Previous — Claude SDK task permission profiles (#149, 2026-07-08)

**Production state before this branch:** service active/healthy on huginmunin. Production runtime
includes PR #150 and the later #152 homeserver delegate-field fix; exact latest deployment marker is
`/home/magnus/repos/hugin/.deployed-commit`.


Implemented a cheapest-first least-privilege gate for `Runtime: claude`: tasks now default to `Permission profile: read-only`, which runs Claude Code in `dontAsk` mode with only read-only local tools and read-only Munin MCP tools pre-approved. The historical full-bypass lane is preserved only when the task explicitly declares both `Capabilities: code` and `Permission profile: trusted-code`; malformed or non-code trusted-code requests downgrade to read-only.

Validation: `npm test -- tests/sdk-executor.test.ts tests/dispatcher.test.ts`, `npm run build`, and full `npm test` passed locally. M5 advisory review accepted in part: added the `Capabilities: code` guard and removed `TodoWrite` from the read-only tool allowlist; rejected the blanket recommendation to remove bypass entirely because #149 explicitly keeps full bypass for trusted code tasks.

PR #150 merged as `ca2ebb9` after green GitHub checks, then deployed to huginmunin on 2026-07-08
via the delegated-worker path plus Grimnir's registry-aware selective deploy for the final marker
repair. During final marker repair, Hugin `main` advanced to `922aa5c` (#152, homeserver delegate
field forwarding); it was verified with `npm test -- tests/homeserver-executor.test.ts`,
`npm run build`, deployed, and stamped so the remote checkout, runtime artifacts, and Grimnir marker
agree.

Production evidence:

- Remote `/home/magnus/repos/hugin` is on `main`, and `.deployed-commit` matches the deployed
  checkout after `grimnir/scripts/deploy.sh hugin`.
- `hugin.service` is active/enabled under the user manager and `/health` returns `status:"ok"`,
  `polling:true`, and `queue_depth:0`.
- Live permission-probe logs showed the intended effective modes before Claude quota stopped
  execution: default profile -> `Permission profile: read-only` / `permissionMode:"dontAsk"`;
  malformed `trusted-code` without `Capabilities: code` -> read-only / `dontAsk`; explicit
  `Capabilities: code` + `Permission profile: trusted-code` -> `permissionMode:"bypassPermissions"`.
- Grimnir registry validation after marker repair reported **7 ok, 0 issues, 0 warnings**.
- Follow-up deploy hardening landed: Hugin `scripts/deploy-pi.sh` and Grimnir `scripts/deploy.sh`
  now exclude both Git directories and Git worktree `.git` files from rsync, preventing a detached
  worktree deploy from corrupting the remote checkout metadata.

Residual caveats:

- Claude on the Pi is quota-blocked until **2026-07-09 21:00 Europe/Stockholm**, so the probes
  validated initialization/permission mode but not successful post-initialization Claude execution.
- The existing non-fatal deploy warning remains: `~/repos/claude-config` is missing on the Pi, so
  the claude-config bootstrap step warns during deploy.

## Session 9 (2026-07-03) — Homeserver (M5) wired as sovereign orchestrator provider + go-live (#137)

The Session-5 roadmap head ("wire a `homeserver` worker provider once the M5 gateway is reachable") unblocked and shipped: gateway live on the tailnet (`100.76.72.59:8080`), Pi's existing PR #107 credential verified working (no key mint needed).

- **PR [#137](https://github.com/Magnus-Gille/hugin/pull/137) → `3ab3208`:** `PROVIDER_CONFIG.homeserver` with request-time env-resolved base URL (`HOMESERVER_GATEWAY_URL` = gateway ROOT, `/v1` appended via new `resolveProviderBaseUrl`); `homeserver` joins `berget` in `SOVEREIGN_OR_LOCAL_PROVIDERS` (**first local private lane**); gateway host derived into the egress allowlist; explicit **$0 pricing** for the 7 gateway chat models; `Model:` accepts `provider|model` (per-task local routing).
- **Reviews (both fixed test-first pre-merge):** Codex gpt-5.5 xhigh — 1 Medium (unconstrained URL trusted as sovereign → `isSovereignGatewayHost` fail-closed validation: loopback/RFC1918/CGNAT/.ts.net/.local only; public hosts incl. `inference.gille.ai` rejected pre-call) + 2 Low. Parallel 4-lens Claude workflow with refute pass — 2 confirmed Medium (env-leaking tests, reproduced by execution; untested guard-vs-`Model:`-override ordering → new `effectiveOrchestratorConfig` + composition tests pin guard-judges-post-override-config).
- **35 new/updated tests; suite 1216 green** (incl. a run with `HOMESERVER_GATEWAY_*` deliberately exported); `tsc` clean; CI green.
- **Go-live done:** Pi `.env` roles all bound `homeserver|qwen3-30b-instruct` (one model — llama-swap holds one; Pi has no cloud keys, so orchestrator was previously non-functional there); deployed via `deploy-pi.sh` (active, healthy). **Live-validated the headline capability:** a `Sensitivity: private` orchestrator task was admitted (all-homeserver roles), planner fanout=3, workers at explicit `$0.000000`, synthesizer merged survivors, 12.5s, exit 0.
- **Follow-up filed: [#138](https://github.com/Magnus-Gille/hugin/issues/138)** — 429/503 backpressure awareness (worker 3/3 failed on parallel fan-out against the single-model gateway — expected symptom; engine resilience covered it). Also noted there: bare pricing-slug namespace assumption.

## Session 9c (2026-07-04) — PR3 savings tracker shipped + live (#142)

- **PR [#142](https://github.com/Magnus-Gille/hugin/pull/142) → `df5c98f`:** per-call ModelCallRecord ledger (all roles); apples-to-apples savings per covered call; `tasks/_savings` aggregate (verdict-store CAS mechanics, lastRunNonce idempotency); `savings` + token counts in result-structured. Codex clean (1 Low); adversarial review: 2 confirmed Mediums (provider token counts vs integer contracts — silent aggregate wipe + dropped result-structured doc), fixed at ingestion + defense in depth. 51 new tests; suite 1390 green.
- **Live-validated:** first measured run — actual **$0**, baseline (claude-sonnet-4-6) $0.0138, **savedUsd $0.0138**, 5 covered / 2 uncovered calls; adaptive verify ran the NEW independent local verifier (`homeserver|qwen3-coder-next-80b`, visible in byModel) and returned verdictOk:true on a subtask. Local-compute directive applied: verifier rebound to 80b (still M5), #141 annotated with local-first escalation ladder.

## Session 9b (2026-07-04) — PR2 verdict layer shipped + live (#140/#141)

- **PR [#140](https://github.com/Magnus-Gille/hugin/pull/140) → `5fc7170`:** the learning loop (ADR `docs/orchestrator-verdict-layer.md`, D5/D6). Planner-emitted taskTypes (gateway's authoritative 22-type taxonomy incl. `claim-verify`); verdict store at `tasks/_verdicts` (batched CAS, detached fire-and-forget, dedicated Munin client, **only VERIFIED verdicts are quality signal** — `unverifiedPasses` streak + `HUGIN_ORCH_REPROBE_UNVERIFIED` re-probe kills the delegate-local absorbing state); adaptive verify gate (`HUGIN_ORCH_ADAPTIVE_VERIFY`, verdict store for cloud / cached fail-open `GET /ledger` for homeserver); verified-fail excluded from synthesis; `orchestratorOutcomes` in result-structured (PR3's raw material). Double review (Codex xhigh: 3 Med; 4-lens refute-pass workflow: confidence-poisoning CONFIRMED BY EXECUTION + 5 more) — all fixed test-first. 124 new tests; suite 1340 green.
- **Deployed + live-validated:** Pi runs `HUGIN_ORCH_ADAPTIVE_VERIFY=on`; validation task completed and `tasks/_verdicts` populated with real rows — `qwen3-30b-instruct|summarize {attempts:2, passes:2}` (gate verified on unknown confidence, verifier passed), `qa-factual`/`synthesis` rows recorded infra errors (excluded from quality rate; the #138 backpressure symptom).
- **Follow-up filed: [#141](https://github.com/Magnus-Gille/hugin/issues/141)** (escalation re-run on stronger tier + broker rating ingestion + router confidence ranking).

**Next:** PR4 (Pi control / M5 execution host split — re-scope first: workers are I/O-bound HTTP today, so land #138 backpressure and revisit when pi-harness workloads exist). Open issues: **#138** (backpressure), **#123** (worker version-drift), **#117** (repo sprawl), **#98** (Tailscale admin console), **#84** (skill-lane go-live — M5 is now a viable cell). Still: clone `claude-config` on the Pi (deploy WARNING).

## Session 8 (2026-07-03) — Heimdall ongoing-tasks view restored (#135)

Magnus couldn't find the ongoing Hugin tasks on the reworked Heimdall page (new split: Heimdall = platform, owning service = content). Root cause: our `GET /heimdall.json` (#116, 2026-06-27) promoted hugin to **Tier-1 self-describing** in Heimdall's discovery, and Tier-1 panels come **only from the descriptor** — Heimdall's static `knownPanelsFor('hugin')` fallback (which carried the Tasks + Task history panels) stopped being consulted, while the v1 `/tasks` page was retired in the same rework. Our `panels: []` blanked the page.

- **Fix (PR [#136](https://github.com/Magnus-Gille/hugin/pull/136) → `38ad855`, closes #135):** declare both panels in `HEIMDALL_DESCRIPTOR.panels` — `{id: hugin-tasks, plugin: hugin, view: tasks, refresh: 60}` + `{id: hugin-history, view: history, refresh: 120}` — the exact shape Heimdall's fallback used (validated against heimdall `src/contract/schema.js` `normalizePanels`). Heimdall's existing `plugins/hugin.js` renders them live from the Munin DB; no push loop, no Heimdall change.
- Red/green TDD; suite 1184 green; `tsc` clean; **Codex review (gpt-5.5 xhigh): clean, no findings**; CI green.
- **Deployed to Pi + verified live:** Pi serves the descriptor with both panels; Heimdall `/services/hugin` (port 3033, Tailscale-bound) references both; fragments render real data (`/api/plugins/hugin/hugin/hugin-tasks` shows the live queue; Task History shows 313 tasks).
- **Ownership note (durable):** hugin's Heimdall page content is declared in `src/heimdall-descriptor.ts` — panels removed there disappear from the dashboard. Heimdall's fallback only applies if the descriptor endpoint is unreachable.

## Session 7 (2026-07-03) — Expired Pi Claude auth: silent overnight drain → classified, pre-flighted, and alarmed (#129)

Resolved issue **#129** (filed by munin-memory): an expired Pi Claude credential silently failed every overnight autonomous task with a bare `failed` tag — the 401 buried in the raw Pi log, cause invisible from Munin, one dead token draining the whole queue. Shipped across 3 merged PRs + 1 follow-up issue, each red/green-ish + **Codex-reviewed** (every finding fixed before merge). Also did the ops **go-live** (refresh Pi credential + wire the Ratatoskr alarm).

| PR | Issue | Merged as | What |
|---|---|---|---|
| [#130](https://github.com/Magnus-Gille/hugin/pull/130) | **#129** (asks 2,3) | `a510ef2` | Distinct `AUTH_FAILED` classification (new `src/failure-classification.ts`: `failure:auth` tag + `- **Failure kind:**` line + structured `errorMessage`) for a Claude SDK 401; + pre-flight OAuth-usage auth probe (`HUGIN_CLAUDE_AUTH_PREFLIGHT`, default on) that short-circuits before a paid run. Codex: 2 Medium (403-as-unauthorized; over-broad classifier patterns) → fixed. |
| [#132](https://github.com/Magnus-Gille/hugin/pull/132) | **#131** | `2a249b5` | Proactive credential alarm (new `src/auth-alarm.ts` pure edge-triggered state machine) delivered via **Ratatoskr's Alert Bus** (`POST /api/send` → Telegram + Heimdall echo). Periodic reaper, Munin-persisted state, restart-safe. Envelopes verified against Ratatoskr's own `validateAlert`. Codex: High (state advanced before delivery) + Medium (Ratatoskr host not in egress allowlist) → fixed. |
| [#133](https://github.com/Magnus-Gille/hugin/pull/133) | **#131 follow-up** | `0a500b2` | **Prod-revealed fix.** The credential file's `accessToken`/`expiresAt` is a short-lived (~8h) token Claude Code **auto-refreshes** via `refreshToken` — so neither `expiresAt` nor a probe-401 is a reliable "dead" signal (the false "expires in ~8h" alarm; worse, the pre-flight would wrongly **block** an overnight task that would have refreshed). Fix: expiry/`unauthorized` gated on **absence** of a refreshToken; the reliable signal is now a real runtime `AUTH_FAILED` fed **reactively** into the alarm's shared deduped edge state. Codex (×2): TOCTOU (stale-`ok` masks reactive-`unauthorized`) → probe moved inside the async lock; + unhandled-rejection guard. |

- **Ops go-live done.** (1) Refreshed the Pi's Claude credential (Magnus ran `/login` on huginmunin; verified the OAuth-usage endpoint returns **200**). (2) Wired the alarm: set `HUGIN_RATATOSKR_SEND_URL` (`http://100.97.117.37:3034/api/send`), `HUGIN_RATATOSKR_SEND_API_KEY` (copied from Ratatoskr's `.env`, never printed), `HUGIN_AUTH_ALARM_CHAT_ID` (`8786385198`) in the Pi's Hugin `.env`. (3) Deployed all three PRs to the Pi; verified **no false alarm** post-fix (a healthy refresh-token credential is silent). Cleared the stale `tasks/_auth_alarm` Munin state (`expiryWarned:true`→`false`, CAS-guarded).
- **Full suite 1183 green** (12 new: 6 classification + 6/11 auth-alarm); `tsc` clean; CI green on every merge.
- **Key insight (in Munin `projects/hugin`):** Claude Code OAuth creds auto-refresh a short-lived access token, so file `expiresAt` and access-token 401s are NOT reliable liveness signals — only a real runtime `AUTH_FAILED` (refresh-token dead / logout) is.

**Next (unchanged, hardware-gated):** wire a `homeserver` worker provider once the M5 gateway is reachable (Tailscale); then PR2 (learning/verdict) → PR3 (savings tracker) → PR4 (Pi/M5 host split). Open issues: **#123** (worker version-drift self-check), **#117** (repo-sprawl consolidation), **#98** (Orin SSH/FIDO2), **#84** (skill-lane slice-one). Still: clone `claude-config` on the Pi to clear the deploy WARNING.

## Session 6 (2026-07-02) — Orchestrator hardening trio merged + Pi redeployed

Cleared the three orchestrator follow-up issues filed from Session 5's Codex review of PR #108, then completed Session 5's outstanding "redeploy main to the Pi" item. All three were red/green TDD + Codex-reviewed (gpt-5.5 xhigh); every finding fixed test-first before merge.

| PR | Issue | Merged as | What |
|---|---|---|---|
| [#125](https://github.com/Magnus-Gille/hugin/pull/125) | **#112** | `4a21385` | Configurable worker `max_tokens` (`HUGIN_ORCH_MAX_TOKENS` env + per-role `RoleBinding.maxTokens`, default 4096); parse `finish_reason`; surface `finish_reason:length` truncation as `WorkerResult.truncated` → engine `warnings[]` → `### Warnings` summary + logs (planner/worker/verifier/synth). Codex: 1 Medium (missing verifier warning) → fixed. |
| [#126](https://github.com/Magnus-Gille/hugin/pull/126) | **#110** | `4dfdc22` | Thread `AbortSignal` end-to-end (`WorkerRequest.signal` → `invoke` → both executors); DirectModel combines signal+timeout & short-circuits pre-aborted; PiHarness kills child on abort; `runOrchestratorTask` aborts the engine when timeout wins or caller aborts; cleared the `currentOrchestratorAbort` leak in `pollOnce` finally. Codex: 1 Low (abort-reason not first-writer-wins) → fixed with fake-timer race test. |
| [#127](https://github.com/Magnus-Gille/hugin/pull/127) | **#111** | `d1ccd80` | Enable private + Berget-sovereign lane: `getDispatcherRuntimeMaxSensitivity("orchestrator")` → `"private"` (was falling back to `internal`, pre-rejecting every private orchestrator task before the role guard). Defers to `assertProvidersAllowSensitivity` (fail-closed, before any model call). Codex security pass: **no leak path**; found orchestrator `Context-refs` were gated-but-never-injected → added `injectedContext` (post-guard) + handoff regression tests. |

- **Stacked PRs, merged bottom-up** (#125→#126→#127). Each squash-merge required rebasing the next branch onto the new `main` (dropping redundant commits) — clean each time; `main` has exactly 3 tidy commits. #127 needed a close/reopen to re-trigger CI after the base retarget (concurrency-group cancellation).
- **Deployed to the Pi** via `deploy-pi.sh` — hugin now `active (running)` PID 516820 on the *orchestrator* code (was pre-orchestrator since Session 5); health `{"status":"ok",...,"polling":true}`. Artefact-delivery + codex/bwrap preflights passed. **One WARNING:** claude-config bootstrap failed — `~/repos/claude-config` needs cloning on the Pi (one-time infra; unrelated to hugin, non-fatal).
- Full suite 1165 green; CI green on every merge.

**Next (unchanged from Session 5, hardware-gated):** wire a `homeserver` worker provider once the M5 gateway is reachable (Tailscale); then PR2 (learning/verdict layer) → PR3 (savings tracker) → PR4 (Pi control / M5 execution host split). Remaining repo issues: **#123** (worker version-drift self-check), **#117** (repo-sprawl consolidation), **#98** (Orin SSH/FIDO2 — admin-console), **#84** (skill-lane slice-one). Consider cloning `claude-config` on the Pi to clear the deploy WARNING.

## Session 5 (2026-06-17) — Vendor-neutral orchestrator shipped (PR #108)

A "big rethink": turn Hugin from a Claude-Code-centric dispatcher into a **vendor-neutral orchestrator** that owns ultracode/Workflow-style fan-out itself, using a roster of cheap cloud + local models picked by price, with **no Claude Code / harness lock-in**. Full design: `docs/orchestrator-redesign.md`.

- **Decisions (research-backed):** Hugin OWNS orchestration (no OSS harness does externally-driveable fan-out well; pi.dev punts orchestration to the caller). pi.dev = future worker harness. Roster: OpenRouter (DeepSeek Flash etc.) + Berget.ai (EU-sovereign lane) + local via the ADR-004 homeserver gateway. Blended ~15–25× cheaper than all-Claude.
- **Built `Runtime: orchestrator`** (`src/orchestrator/*`): plan → concurrent cheap-worker fan-out → optional verify → synthesize, all roles vendor-neutral `provider+model` bindings via one injected `ModelInvoker`. Plus `model-pricing.ts`, a price-aware router tiebreaker, configurable active subscriptions (`HUGIN_ACTIVE_SUBSCRIPTIONS`), `ollama-pi` demoted to explicit-only, and a fail-closed sensitivity guard (private ⇒ sovereign/local only, zero spend otherwise).
- **Live-validated** end-to-end against OpenRouter (`deepseek-v4-flash`) + Berget (`Llama-3.1-8B`) + Google (`gemini-flash`): real fan-out → coherent synthesis, real `totalCostUsd`. Caught + fixed real bugs (pi v3 JSONL parser, Berget `max_tokens` OOM).
- **Codex-reviewed** (gpt-5.5 xhigh, no critical findings): fixed 6 findings pre-merge; filed 3 follow-ups → issues **#110** (AbortSignal threading), **#111** (private+Berget lane), **#112** (configurable max_tokens + finish_reason).
- **Merged PR [#108](https://github.com/Magnus-Gille/hugin/pull/108)** (full suite 1120 green, CI passed). Also synced **PR #107** (`homeserver-executor.ts`, the M5 gateway dual-path executor) which had landed on main meanwhile.
- **M5 (BosGame Strix Halo 128GB) arrived 2026-06-17** — being provisioned by another agent. Unblocks the local `/delegate` lane, private-capable local workers, PR4 host split, and PR2's real ledger.
- **Worktree retained:** `/Users/magnus/repos/hugin-orchestrator` (branch `feat/orchestrator-workflows`, merged) holds a gitignored `.env` with OpenRouter + Berget keys for live testing — reuse for PR2.

**Next:** when the M5 gateway is reachable (Tailscale), wire a `homeserver` worker provider (uses `homeserver-executor.ts`, `HOMESERVER_GATEWAY_URL`). Then PR2 (learning/verdict layer) → PR3 (savings tracker) → PR4 (Pi control / M5 execution host split). **Redeploy main to the Pi** — it still runs pre-orchestrator code.

## Session 4 (2026-06-15) — Orin Nano GPU cell LIVE in Hugin

End-to-end: recovered the Orin, benchmarked it, fixed a config bug, deployed to the Pi, smoke-tested, and demoed a draft→review pipeline.

- **Recovered the cell.** Host ollama 0.24.0 had auto-started after a reboot and was squatting `:11434`, crash-looping the dustynv GPU container. Stopped host ollama → container healthy. Later **`sudo systemctl disable ollama`** on the Orin (Magnus) so it never recurs.
- **Hardware-verified model envelope.** The 8 GB Orin is a hard **~3B cell**: `qwen2.5-coder:7b` AND `qwen3:4b` both **OOM** (contiguous CUDA buffer alloc fails). `qwen2.5-coder:3b` fits at **18 tok/s, 100% GPU**. 7B/8B coders need the BosGame/Mac-Studio tier.
- **PR [#104](https://github.com/Magnus-Gille/hugin/pull/104) merged** (`db86e14`) — `ollama-orin` registry default `7b → 3b` (7b would 500 every defaulted task).
- **GPU-memory wedge recovered without a reboot** — the big test pulls flooded page cache and broke even the 3b; deleting the oversized models freed it (drop_caches/reboot are password-gated, not in the Jetson NOPASSWD grant — friction logged).
- **Deployed merged `main` to the Pi** via `deploy-pi.sh` (Pi was 5 commits behind on old code); added `OLLAMA_ORIN_URL` to Pi `.env`. Pre-deploy backup on Pi branch `pi-predeploy-20260615` (snapshot `5aa104b`).
- **Smoke test:** task pinned `Ollama-host: orin` → `effectiveHost: orin`, exit 0, 5 s, no fallback. ✅
- **Capability test (LRUCache, medium):** bare 3B passed the happy path but failed update-marks-MRU + crashed (KeyError) + missed O(1). Classic small-model profile.
- **Pipeline demo (the fix):** `ollama-orin` draft → `claude-sdk` review (read draft from Munin, ~8¢) → corrected code passed all in-spec tests. Proves the cheap-local-draft + cloud-review pattern (the #84 skill-lane concept) works on real hardware.
- **Architecture note:** Pi (`huginmunin`) runs Hugin+Munin and orchestrates; Orin (`magnus-desktop`/`100.127.176.78`) is the GPU workhorse Hugin calls over HTTP.

## Session 3 (2026-06-15) — all 4 sweep PRs reviewed & merged

Reviewed and merged the four PRs left open by the 2026-06-01 autonomous sweep. Both code PRs were independently reviewed (MERGE verdicts, fail-closed property on #102 verified at 5 layers). All CI green; #102 re-ran green against the post-#100 main before merge.

| PR | Track | Merged as |
|---|---|---|
| [#100](https://github.com/Magnus-Gille/hugin/pull/100) | Wire Orin host (#97) | `fa71a55` — `orin` host + `OLLAMA_ORIN_URL` end-to-end (hosts, registry `ollama-orin`, pipeline-ir, egress, index, CLAUDE.md). |
| [#99](https://github.com/Magnus-Gille/hugin/pull/99) | Tailscale ACL audit | `583e9c0` — `docs/security/tailscale-orin-acl-audit.md`; issue [#98](https://github.com/Magnus-Gille/hugin/issues/98) remains open (remediation is admin-console work). |
| [#101](https://github.com/Magnus-Gille/hugin/pull/101) | OPF on Orin (#56/#97) | `67fa7b7` — blocker doc; Orin bf16-native confirmed (no mkldnn workaround). Run still needs manual SSH finish. |
| [#102](https://github.com/Magnus-Gille/hugin/pull/102) | #84 slice-one | `3ddf550` — frontmatter procedure + 4 artifacts + `consultSkillLane` behind `HUGIN_SKILL_LANE` (default off, **fail-closed**). |

## ⏭️ Remaining — needs Magnus / hardware access (NOT code-completable)

1. ✅ **DONE (session 4): Deploy Orin** — live, smoke-tested, registry default fixed (#104), host ollama disabled. Orin is a 3B cell (`qwen2.5-coder:3b`).
2. **Remediate #98** in Tailscale admin console — SSH `check` action is now active (it gated this session's Pi access — good); finish the rest (tags, scoped src excluding Pi; passphrase/HW-back the laptop `~/.ssh/id_ed25519`).
   - Optional: add `vm.drop_caches` (+ scoped reboot) to the Orin `magnus-jetson-ops` NOPASSWD grant so a wedged Jetson GPU can self-heal unattended.
   - Cleanup: delete Pi backup branch `pi-predeploy-20260615` once confident the deploy is solid.
3. **Finish #101 OPF run** — SSH Orin manually, run the 4 followup commands (`pip install -e ... --no-deps`, rsync fixtures, `bench-opf.sh --device cuda`, rsync back + `run-pii-eval.ts`), commit results under `eval/privacy-filter/results/orin/`.
4. **#84 go-live** — do **NOT** flip `HUGIN_SKILL_LANE=on` until a real active RouteBinding + live cell + local executor exist (6 go-live steps in PR #102 body; lane is a no-op today).
5. **Remove `magnus-docker-debug`** sudoers grant once Orin setup is stable: `sudo rm /etc/sudoers.d/magnus-docker-debug`.

## Completed This Session (2026-06-01)

### PR #96 merged — #56 closed
- Reviewed and squash-merged `feat/56-opf-pii-eval-harness` → main (commit `132a7c5`).
- Closed issue #56 with verdict summary: regex baseline stays inline; OPF reserved for faster-host async path.

### #97 filed — Orin Nano inference cell
- Researched best-fit models for 8 GB Orin Nano (Qwen3-Coder-30B-A3B **does not fit** — all 30B params resident; Qwen2.5-Coder-7B is the ceiling, 3B in practice with desktop running).
- Created [issue #97](https://github.com/Magnus-Gille/hugin/issues/97) and added to Grimnir Roadmap board.

### Orin Nano GPU inference cell — fully operational
End-to-end setup on `magnus-desktop` / `100.127.176.78` (Tailscale):

**Hardware confirmed:** Jetson Orin Nano Super 8 GB, L4T R36.4.7, CUDA 12.6 / compute 8.7 (Ampere, bf16-native).

**ollama via dustynv/ollama:0.6.8-r36.4-cu126-22.04:**
- Host ollama 0.24.0 segfaults on GPU (JetPack6 CUDA runner bug); dustynv image fixes it.
- Container `ollama-jetson` running: `docker run -d --runtime nvidia --network host --restart unless-stopped -e OLLAMA_HOST=0.0.0.0:11434 -e OLLAMA_MODELS=/data/models/ollama/models -v ollama_jetson:/data ... ollama serve`
- `qwen2.5-coder:3b` (1.9 GB) pulled and persisted to `ollama_jetson` volume.

**Key finding — headless required:**
- With desktop running: NvMap ENOMEM on contiguous 1.8 GB cudaMalloc despite 6 GB free (fragmentation). Max 22/37 layers offloaded → 8.3 tok/s (= CPU, no gain).
- `systemctl isolate multi-user.target` → full 37/37 layer GPU offload → **18.1 tok/s gen, 163 tok/s prompt eval** (~2× Pi).
- Made permanent: `set-default multi-user.target` committed on Orin.

**Benchmark (qwen2.5-coder:3b, num_ctx 4096):**
| Config | gen tok/s | prompt tok/s |
|---|---|---|
| Pi (CPU, #56 reference) | 8.8 | slow |
| Orin partial GPU (desktop up) | 8.3 | — |
| **Orin full GPU (headless)** | **18.1** | **163** |

**Sudo/auth model on Orin** (documented in `decisions/orin-ssh-auth` in Munin):
- SSH login: YubiKey FIDO2 (primary + backup) or password; `ssh orin` alias on Mac.
- Scoped NOPASSWD grants: `magnus-jetson-ops` (jetson_clocks, nvpmodel, systemctl ollama) + `magnus-docker-debug` (docker ps/logs/inspect/restart/stop/rm on ollama-jetson only).
- `docker run/exec`, `sudo bash` etc. remain password-gated.
- Tailscale (`magnus@100.127.176.78`) bypasses the YubiKey (no FIDO2 on Tailscale SSH) — Tailscale ACL policy should be audited separately.

## Open Issues (post-sweep)
- **#84** skill-distillation go-live capstone — slice-one authored in **PR #102** (fail-closed); go-live infra steps remain (cell + active binding + executor).
- **#97** Orin Nano cell — host wiring in **PR #100**; OPF benchmark in **PR #101** (partial); deploy + `magnus-docker-debug` teardown still pending.
- **#98** (new) Orin SSH YubiKey bypass — remediation is admin-console/host work (see PR #99 doc).

## Next Steps
1. **Wire Orin into Hugin** — add `orin` host to `src/ollama-hosts.ts`, add `OLLAMA_ORIN_URL` env to CLAUDE.md env table + deploy to Pi. TDD change + PR.
2. **OPF on Orin GPU** — install OPF in venv (CUDA path, no mkldnn workaround), re-run `bench-opf.sh` + `run-pii-eval.ts`, commit results under `eval/privacy-filter/results/orin/`.
3. **#84 slice-one authoring** — cell-agnostic, fully unblocked. Pick deterministic procedure (TS import normalization or markdown frontmatter), author procedure package + TaskClassifier + eval suite + grader.
4. **Tailscale SSH ACL audit** — Tailscale to Orin bypasses YubiKey; confirm ACL policy is intentional.
5. **Remove `magnus-docker-debug`** once Orin inference setup is stable: `sudo rm /etc/sudoers.d/magnus-docker-debug`.

## Key state
- `main` is clean at `132a7c5`
- Orin (`magnus-desktop`, `100.127.176.78`): headless, ollama-jetson container up, qwen2.5-coder:3b on GPU, 18.1 tok/s
- Pi (`huginmunin.local`): Hugin @ main, worker_id `hugin-huginmunin`, scratch clean
- `src/skill/` system on main (fail-closed); `HUGIN_SKILL_LANE=off` until #84 go-live
- OPF findings: `docs/security/privacy-filter-evaluation.md`; Pi artifacts: `eval/privacy-filter/results/huginmunin/`
- munin-memory MCP: known session-local tool-registration race (friction logged); workaround: `/mcp` → Reconnect
