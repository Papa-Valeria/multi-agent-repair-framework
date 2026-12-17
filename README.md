# Multi-agent repair framework: research baseline verification

The final research baseline is the verified worktree, which can differ from HEAD.
The [freeze report](docs/PHASE_14_FINAL_REPORT.md) and
[freeze manifest](docs/FINAL_FREEZE_MANIFEST.json) define its evidence and limitations.

## Dependencies and verification

Use the Node/npm dependency graph recorded by the root package and lockfile.
This campaign checked the existing installation against the lockfile; it did not
perform or qualify a fresh installation. No dependency upgrade is part of the freeze.

From the repository root:

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run build:client
```

`npm.cmd` preserves argument forwarding on the qualified Windows environment.
The equivalent package commands are `npm test`, `npm run build` and `npm run build:client`.
The complete test command has no filter, retry or forced exit.

## Application and experimental workflow

The package defines the server entrypoint `start:server` and the client entrypoint
`dev:client`. The server entrypoint binds port 3000 on all interfaces; do not expose
it as an unauthenticated public research service. Live external-provider operation
and clean-room setup are not qualified by the controlled fixture campaign.

Experiments explicitly configure repository scope, treatment, model and Oracle
profiles. The singleton planner assigns independent identities. Authoritative
paired analysis requires the intentionally shared pre-execution Phase 13 identity
convention; it never infers pairs from tasks or timestamps.

The frozen execution chain is plan, treatment, FSM, technical gate and Oracles,
V5 persistence/read/replay, then version-aware raw analytics, frontend display and
the separate descriptive paired view. Autonomous and Human-Augmented outcomes,
observed zero and unavailable observations remain distinct.

## Manifest verification

The [worktree manifest](docs/FINAL_WORKTREE_MANIFEST.json) lists relative paths,
categories and SHA256 hashes. Its digest uses the frozen canonical JSON serializer,
with entries sorted by relative path. Explicitly excluded finalization documents
are hashed separately in the [evidence index](docs/FINAL_EVIDENCE_INDEX.json), avoiding
recursive self-hashes. The final freeze test suite checks the persisted inventory,
the actual final freeze manifest and all nine persisted evidence-index hashes.
Hashes demonstrate consistency/drift detection, not a signed authenticity guarantee.
## Post-acceptance Workbench

Use the Settings gear to choose Python/pytest or Java/Maven/JUnit 5, a local model
preset and advanced inference options. Apply affects only the next run; Cancel
discards the draft. Settings are locked during execution/finalization and replay.
The live run retains its own configuration snapshot. Effective commands and
profiles are read-only in the persisted artifact; REQUIRED gates cannot be disabled.
CREATE requires an absent application target and pre-existing authoritative tests.
At T0, inline runtime/model selectors edit the same Settings draft; Change settings
opens that draft and Apply/Cancel remain its only commit/discard actions. File rows
support adding/removing paths while retaining the existing newline manifest parsing.
New model selections offer Qwen and Code Llama only. Existing DeepSeek configurations
remain compatible and visible as non-selectable current values; historical data is unchanged.

Baseline Running has a dedicated Single-Agent surface. The structured live phase
is authoritative; individual gates remain not observed until structured Oracle
results exist. Logs are displayed unchanged, without inferred progress, timestamps
or telemetry. Missing live measurements use an unavailable marker, and the patch
remains an empty read-only view until a structured candidate exists. Advanced
details are initially collapsed and contain the existing locked task configuration.

Baseline terminal CONVERGED, UNRESOLVED and FAILED share a session-driven layout.
Only structured observations populate pipeline gates and Oracle results; failure
phase is not interpreted as an unobserved Oracle failure. Missing BE counters,
completion time and aggregate model invocations remain unavailable. The existing
workspace editor and HUMAN actions retain their TARGET eligibility, TEST protection
and finalization guards; Human state never replaces the autonomous outcome.
Recorded logs are initially visible without timestamp or telemetry inference.
Configuration, selected history, provenance and diagnostics remain in collapsed
advanced details. Artifacts without an editable workspace are displayed read-only.
The benchmark selector retains its UI selection when that configuration is moved.

Multi-Agent Running, CONVERGED, UNRESOLVED and FAILED use one live-workspace shell.
Running displays only the structured macro-phase; missing live observations remain
unavailable. Session iteration target is separate from the BE semantic-iteration
count. Oracle results and patch follow the selected record; Refinement completion
is never inferred from outcomes, history length or logs. A sole recorded candidate
can be shown read-only when no semantic history exists; ambiguous candidates remain
in Advanced details rather than selecting the latest automatically. Workspace and
HUMAN handlers/guards are unchanged. Advanced details start collapsed, including
the execution log for CONVERGED; other states show the existing raw log initially.
T0, Baseline, stored inspection, Replay and Analytics retain their presentation.

The global Recent Runs modal loads persisted history independently of live sessions.
Its search, filters and sorting affect only the displayed run list, not analytical
populations. Runtime filtering is unavailable because history summaries do not
include runtime profiles; Inspect shows the recorded configuration. Research
Analytics separates Overview, Performance, Efficiency, Oracles and Runs, with raw
and legacy evidence retained in expandable details.
Inspect shows a read-only artifact; Replay uses the existing artifact GET and
historical presentation, never model/Git/Oracle execution. Neither restores a
mutable session after restart. Return to live workspace explicitly leaves replay.
History and Research Analytics show valid runs alongside explicit artifact warnings.
HUMAN editing is restricted to eligible targets of the latest terminal live
session, including unchanged targets; tests, archives and earlier iterations
remain read-only with a reason. Reverting an edit removes its pending draft.
Verify/Approve preserves the separate autonomous outcome.

These frontend changes are not a new final freeze; the recorded Phase 14 and
post-acceptance backend evidence remain historical until the next authorized freeze.

## Post-acceptance backend runtime configuration

Experimental task execution supports only `PYTHON_PYTEST` and `JAVA_JUNIT` on
`POST /api/tasks/:id/execute` and the paired execution endpoint. Omitting the
profile preserves the Python/pytest path and its explicit Oracle configurations.
Java derives its canonical Maven/JUnit commands on the server; explicit Oracle
overrides are rejected. JavaScript and TypeScript remain framework implementation
languages, and the framework continues to use Node.js and Jest for its own tooling
and tests. Historical TypeScript/Jest artifacts remain readable and are not rewritten.

Analytics history keeps its array response. Invalid artifacts are logged explicitly
and exposed through `X-Artifact-Error-Count`; request
`GET /api/analytics/history?diagnostics=true` for `{ runs, errors }`.
Summary aggregation also reports excluded-artifact counts without changing formulas.
Artifact files and direct persisted-run parsing are not rewritten or reinterpreted.

Backend telemetry logs explicitly distinguish tokens, inference, Oracle and total
duration. The existing browser log text is unchanged. Live session/configuration
Maps remain in-memory; persisted runs are readable, but operational session restore
is not implemented.

Historical Phase 1-14 manifests are retained unchanged. These post-acceptance
changes require the separately authorized re-freeze; this is not a new freeze.
