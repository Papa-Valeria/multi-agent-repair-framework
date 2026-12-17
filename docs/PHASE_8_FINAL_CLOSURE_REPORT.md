# PHASE 8 FINAL CLOSURE REPORT

## 1. FROZEN BASELINE

Phases 1-7 and 8A retain their frozen behavior. Phase 8B established the runtime
representability boundaries; Phase 8C completed the additive B1/B3 amendment.
`schemaVersion: 5` and opt-in `observationVersion: 1` remain unchanged.

Final Closure found and corrected persistence wiring/validation defects, but
also reproduced two legitimate histories that the frozen contract cannot
persist completely. Consequently this report does **not** close Phase 8.
Green regression tests include explicit reproductions of those blockers;
they are not evidence that the blockers have been resolved.

Evidence keys used below:

- **P**: [PlannedExecutionV5Persistence.test.ts](../tests/PlannedExecutionV5Persistence.test.ts), 7 tests.
- **F**: [Phase8FinalClosure.test.ts](../tests/Phase8FinalClosure.test.ts), 27 tests.
- **R**: [StoredRunV5Representability.test.ts](../tests/StoredRunV5Representability.test.ts), 62 tests.
- **C**: [Phase8CBuildEvidence.test.ts](../tests/Phase8CBuildEvidence.test.ts), 15 tests.
- **I**: [ArtifactV5Invariants.test.ts](../tests/ArtifactV5Invariants.test.ts), 15 tests.
- **S**: [TelemetryStorageV5.test.ts](../tests/TelemetryStorageV5.test.ts), 8 tests.

All PASS claims below concern the demonstrated paths and invariant properties.
They must not be interpreted as a universal representability guarantee:
the explicitly FAIL/BLOCKED criteria identify where that guarantee fails.

## 2. FINAL V5 ARCHITECTURE

Execution plan -> assigned replication identity -> real FSM/runtime ->
event-captured V5 records -> canonical materializer -> V5 invariants ->
temporary JSON file -> rename -> schema-5 artifact -> storage reader ->
V5 parser/invariants -> historical typed representation.

No alternate V5 builder, downgrade writer, migration, or replay executor was
added. The writer and read/replay implementation were not changed by Final
Closure.

## 3. REAL EXECUTION PATH

1. [POST /api/tasks/:id/execute](../src/server/app.ts) calls
   [createSingleTreatmentExecutionPlan](../src/experiments/ReplicationExecutionPlan.ts).
2. Its immutable replication identity is passed to the constructor of
   [RefinementFSM](../src/orchestration/RefinementFSM.ts).
3. The route executes `runBaseline` or `runLoop`, then obtains
   `getReplicationIdentity` and `getV5RuntimeRecords`.
4. [TelemetryStorage.saveRun](../src/telemetry/TelemetryStorage.ts) calls
   `materializeStoredRunV5`, then
   [assertStoredRunV5Invariants](../src/telemetry/ArtifactPersistenceInvariants.ts),
   then `writeRun`.
5. `getRun` -> `readStoredRuns` -> `parseStoredRunV5` returns validated historical
   data. Repeated reads are the existing replay surface, not a new executor.

P tests the actual Fastify route with injection, both execution modes, real
Coder/Reviewer classes, real telemetry, real Git applicability/apply/rollback,
real Build subprocesses and real Test Harness subprocesses. Only model HTTP
responses, Semgrep, and explicitly selected failure boundaries are controlled.
Storage is redirected to an isolated temporary directory without replacing
its producer, validation, atomic writer, or reader.

The route integration exposed an absolute Functional Test execution cwd being
persisted as profile configuration. It now stores the equivalent normalized,
repository-relative cwd while execution/finalization retain the absolute cwd.
Importing the exported Fastify instance no longer starts a listener; direct
CLI execution still does.

## 4. CANONICAL MATERIALIZER

[TelemetryStorage.materializeStoredRunV5](../src/telemetry/TelemetryStorage.ts)
is the sole canonical V5 materializer. Its inputs are the runtime session,
planned/runtime identities, captured fixture sources, actual configuration,
and event-captured records. Its output is `StoredRunV5`.

`saveRun` validates that output before entering the atomic writer. It does not
reconstruct missing invocations, candidates, attempts, gate observations,
semantic iterations, coverage or Oracle results. Existing parse assertions
are validation boundaries, not alternate materializers or casts bypassing
validation.

## 5. SAVE POLICY

- `saveRun`: new runtime V5 only.
- `saveLegacyRun`: explicit legacy V4 fixture/compatibility path only.
- No production execution-route call to the legacy writer.
- Missing/inconsistent V5 evidence rejects before a file is written.
- The route reports persistence failure explicitly; no fallback artifact.

P verifies one V5 save and zero legacy-writer calls. F verifies empty output
directories, including no temporary files, for invalid saves. The flapping
probe verifies the same fail-closed policy for the remaining runtime blocker.

## 6. IDENTITY ROUNDTRIP

- Replication IDs are assigned before FSM construction, not by storage.
  Planned identity, FSM getter, save context, artifact and replay are equal.
- Record IDs and parent links come from runtime collection and are preserved.
- The materializer assigns `runId` once when the session lacks one; the route
  returns that persisted ID. Artifact metadata/session, filename and replay
  agree. The pre-save session has no independently generated ID.
- Metadata timestamp is assigned once on initial save. Repeated read/replay,
  amended finalization and pre-amendment finalization preserve it.
- The filename contains the sanitized task, mode, timestamp and run ID; it is
  not assumed to be simply `<runId>.json`.
- Runtime/public session types have no independent timestamp field.

Evidence: P, F, S and the replication assignment/propagation suites.

## 7. PROFILE / CONFIG / FIXTURE

The profile retains the frozen fingerprint payload and `CONFIG_FINGERPRINT_V1`.
F verifies actual selected command/args/configuration, normalized cwd, matching
fingerprint and a changed fingerprint when Build configuration changes.
Execution manifests/hashes are not added as fingerprint payload fields.

The route captures issue specification, target sources and test sources before
execution. For CREATE the existing missing-target representation is an empty
initial-source entry, not post-apply contents. P proves CREATE cannot
retroactively populate that snapshot.

Amended snapshot validation now checks its source-map shape, issue spec,
manifest file sets and content identity using the existing fixture identity
algorithm. Mutating snapshot contents while retaining copied hashes is
rejected. Pre-amendment absence semantics are preserved.

## 8. EXECUTION RECORDS

P/R cover successful extraction, model/extraction failure, technical retries,
rejected and applied candidates, independent gate observations and real
semantic evaluations. P executes actual Reviewer inference/usage after a
failed verification and preserves the candidate/iteration relationship.
Baseline emits no synthetic Reviewer record.

The recovered model/extraction scenarios exposed a wiring defect: legacy loop
positions were used as V5 semantic targets and Reviewer parents after a call
that never entered semantic verification. Collection now uses the next actual
semantic ordinal and the actual recorded Reviewer parent. It does not alter
runtime budgets, retry/terminal policy, legacy iteration history, or insert a
fake semantic iteration. P verifies targets `[1, 1, 2]`, per-target attempts
`[1, 2, 1]`, semantic ordinals `[1, 2]` and Reviewer parent 1.

**Remaining exception:** after first verification failure and real Reviewer
feedback, a repeated applicability-PASS patch is rejected by anti-flapping.
Two Coder calls/gate events exist but only one technical attempt/candidate can
be emitted under the frozen rejection rules. The explicit guard prevents
persistence. P reproduces it through the real route.

## 9. PATCH PROVENANCE

R verifies RAW-only rejection; RAW -> APPLIED; RAW -> NORMALIZED -> APPLIED;
PASS -> application failure; applicability exception; and CREATE in both modes.
Hashes and structural violations survive persistence/read without substitution.
APPLIED/hash remain null until successful apply. P additionally exercises real
Git/CREATE and checks no repository mutation during replay.

B2 retains its original application failure, candidate and rejection while
APPLIED/hash/final verified hash remain null. Final verified hash is retained
only for autonomous success, independently of candidate verification: F
verifies both modes when verification succeeds but rollback fails.

The unpersistible flapping history still prevents a universal provenance
roundtrip claim. No synthetic APPLIED or fake failure category was introduced
to conceal it.

## 10. BUILD EVIDENCE

C/R cover command PASS with unavailable/complete/incomplete/empty observed
coverage, FAIL, EXECUTION_ERROR, NOT_AVAILABLE and CREATE included/excluded
from the manifest. The authoritative source remains the configured tool's
`BUILD_FILE_MANIFEST_V1` stdout report, with the frozen manifest hash.

Exit success, target lists and diagnostic filenames do not establish coverage.
Truncated stdout cannot establish observed coverage. Malformed/multiple
reports and mismatched hashes/required files are rejected. P executes a real
tool which reads and syntax-checks the actual listed JavaScript inputs before
reporting the manifest. Replay does not execute that tool again.

No configuration schema, fingerprint definition or contract field was added.

## 11. ORACLE / AVAILABILITY

The frozen PASS/FAIL/NOT_AVAILABLE/EXECUTION_ERROR/BLOCKED vocabulary and
downstream rules remain unchanged. R preserves `blockedBy` for Build failure,
Build execution error and Semgrep execution error; Semgrep FAIL retains its
existing non-blocking relationship to Functional Test.

F verifies observed duration zero with execution/metrics available versus
unavailable Oracle duration and null/unavailable cumulative timing. It also
verifies actual zero-token responses versus absent usage through inference,
save and replay. No `value ?? 0` or truthiness availability inference was added.

Amended Oracle validation now reuses existing Applicability, Semgrep and
Functional Test invariants against persisted evidence. A contradictory PASS
label cannot mask a finding or failed report. These are transient validation
views, not persisted observations or replay executions. BLOCKED/NOT_AVAILABLE
do not manufacture evidence to call a validator. F verifies unavailable
Semgrep retains null evidence and false observation flags.

## 12. TERMINAL / FINALIZATION

Terminal resolution remains owned by the frozen runtime policy. Read/replay
validates rather than replaces the stored outcome/reason. R covers B2/B4/B5
and other representable terminal scenarios.

F verifies that a real human override after successful autonomy preserves
metadata, timestamp, replication, attempts, gate observations, autonomous
provenance and Oracle/semantic history. Only frozen finalization fields and
the separate human override patch/hash change. A pending edit is not
Human-Augmented. Amended validation rejects inconsistent finalization,
missing approval commit and premature human flags.

**Remaining exception:** the existing approval route permits a human override
after a FAILED autonomous extraction with no candidate. Its gate checks and
real Git commit succeed, but V5 has no autonomous candidate/semantic owner for
`candidate.patch.humanOverride`. The storage finalization guard rejects the
update. The route returns HTTP 500 with `committed: true`; the artifact stays
at its original autonomous NOT_FINALIZED state. F verifies the real commit,
unchanged artifact bytes and explicit error response.

This is not a successful Human-Augmented roundtrip. Neither a synthetic
autonomous candidate nor a new contract location was introduced.

## 13. REPLAY

P/R/F prove repeated historical reads are deep-equal and preserve artifact
bytes. P changes the live target contents before replay and still retrieves
the captured fixture/history. CREATE replay leaves repository status and
missing created-file state unchanged after runtime rollback.

Call-count spies cover Coder, Reviewer, normalization, applicability,
structured gate, apply, rollback, Build, Semgrep, Test Harness, model HTTP and
record/replication getters. Read/replay does not call them. IDs, decisions,
coverage and availability are not regenerated. Pure invariant/hash
verification does not replace persisted values.

## 14. PRE-AMENDMENT V5

I/R/S/F cover pre-amendment parsing and byte-preserving repeated read.
F also finalizes a successful old V5 with old FILE_MANIFEST Build coverage
derived from the observed tool manifest in the test fixture.

No observation discriminator, gate list or Build evidence is injected during
read or old V5 finalization. Unknown observation versions and amended fields
without their discriminator reject; they do not retry as V4.

Additional amended snapshot/Oracle/finalization shape checks are conditional
on `observationVersion: 1`. The final verified hash correction aligns
validation with the already-existing producer distinction between candidate
verification and autonomous success.

## 15. LEGACY V1-V4

F exercises each schema version independently, records artifact bytes,
performs repeated reads and summary/comparability inspection, and verifies
unchanged schema/bytes with no V5 observation fields injected.

V1 retains unknown comparability (`inferenceTimeoutObserved=false`,
`agentUsageObserved=false`); V2-V4 retain the observed fixture's comparability.
No migration or write occurs on read. Explicit historical writers/updates
remain authorized compatibility paths, not the new execution path. Existing
legacy regression suites all pass.

## 16. MATERIALIZATION BLOCKER AUDIT

The inherited audit found **17 FSM blocker call sites**: 13 valid guards,
3 obsolete/redundant temporary guards and 1 flapping bug/contract boundary.
Final Closure removed the three obsolete registrations, leaving **14 sites:
13 ACTIVE VALID GUARD and 1 BUG**. The bug remains visible and blocks closure;
it was not relabeled as invalid user/runtime data.

All FSM symbols below refer to [RefinementFSM](../src/orchestration/RefinementFSM.ts).
Additional storage/parser/fallback occurrences are classified separately.

| Guard | File/Symbol | Classification | Final action |
|---|---|---|---|
| Extracted candidate without model invocation | FSM `recordCoderInvocation` | ACTIVE VALID GUARD | Retained; missing observation is invalid |
| Noncontiguous Coder failure attempts | FSM `recordCoderInvocation` | ACTIVE VALID GUARD | Retained |
| Wrong prior blocking Oracle | FSM `recordSemanticIteration` | ACTIVE VALID GUARD | Retained; B5 scenarios persist without triggering it |
| Orphan Reviewer parent | FSM `recordReviewerInvocation` | ACTIVE VALID GUARD | Retained; actual semantic-parent wiring corrected |
| Unknown Baseline Coder failure category | FSM `runBaseline` | ACTIVE VALID GUARD | Retained; real Coder emits typed failures |
| Unsupported Baseline applicability result | FSM `runBaseline` | ACTIVE VALID GUARD | Retained; malformed tool result |
| Incomplete Baseline technical evaluation | FSM `runBaseline` | ACTIVE VALID GUARD | Retained; known B3 failures use independent observations instead |
| PASS plus NOT_APPLICABLE Baseline blocker registration | FSM `runBaseline` | OBSOLETE TEMPORARY GUARD | Removed; real applicability validation remains |
| Applied Baseline evaluation without complete decision | FSM `runBaseline` | ACTIVE VALID GUARD | Retained; no fabricated OracleDecision |
| Redundant completed-Baseline-without-decision registration | FSM `runBaseline` | OBSOLETE TEMPORARY GUARD | Removed; preceding decision construction makes branch unreachable |
| Incomplete technical candidate evaluation | FSM `runLoop` | ACTIVE VALID GUARD | Retained for invalid/incomplete tool contracts, not amended B3 paths |
| Applicability NOT_AVAILABLE without attempt outcome | FSM `runLoop` | ACTIVE VALID GUARD | Retained; real applicability gate does not emit this status |
| PASS plus NOT_APPLICABLE Multi-Agent blocker registration | FSM `runLoop` | OBSOLETE TEMPORARY GUARD | Removed; result validation remains |
| Applicable repeated patch rejected before apply | FSM `runLoop`, flapping gate | BUG | Retained fail-closed; CONTRACT BLOCKER 1, real-route regression added |
| Applied candidate without complete decision | FSM `runLoop` | ACTIVE VALID GUARD | Retained |
| Untyped Coder failure | FSM `generateApplicablePatch` | ACTIVE VALID GUARD | Retained |
| Incomplete applicability result | FSM `generateApplicablePatch` | ACTIVE VALID GUARD | Retained; typed B3 errors are exempt and persist |
| Runtime blocker list, identity equality and source identity | [TelemetryStorage.materializeStoredRunV5](../src/telemetry/TelemetryStorage.ts) | ACTIVE VALID GUARD | Retained; pre-write rejection, no downgrade |
| Human override without autonomous candidate owner | [TelemetryStorage.updateStoredRunV5Finalization](../src/telemetry/TelemetryStorage.ts) | ACTIVE VALID GUARD | Retained; exposes CONTRACT BLOCKER 2 for a route-authorized history |
| Old observation version branch | [assertStoredRunV5Invariants](../src/telemetry/ArtifactPersistenceInvariants.ts) | LEGACY EXPLICIT PATH | Retained; no injection/migration |
| Explicit V4 save and legacy version-specific updates/read | [TelemetryStorage](../src/telemetry/TelemetryStorage.ts) | LEGACY EXPLICIT PATH | Retained; no execution-route caller |
| Legacy fixture writers, invalid-version and representability fixtures | Tests, including P/F/R/S | TEST-ONLY | Retained |
| Non-structured applicability adapter | FSM `evaluateTechnicalGate` | TEST-ONLY | Existing lightweight mock compatibility; real Git supplies structured method |
| Git fuzzy fallback | [GitManager](../src/git/GitManager.ts) | ACTIVE VALID GUARD | Existing explicit apply policy, not storage-version fallback; unchanged |
| Reviewer deterministic fallback | [ReviewerAgent.review](../src/agents/ReviewerAgent.ts) | ACTIVE VALID GUARD | Explicit observed failure provenance retained; no success-shaped V4 fallback |
| Missing Build manifest -> explicit coverage NOT_AVAILABLE | FSM `toOracleObservation` | ACTIVE VALID GUARD | Retained; no synthetic observed coverage |

No obsolete B1/B2/B3/B4/B5 materialization blockers remain. Residual flapping
representability and candidate-less human finalization are genuine unmet
Phase 8 requirements, not deferred analytics work.

## 17. FINAL SOURCE AUDIT

Scoped searches found no unresolved V5 persistence/replay TODO/FIXME, skipped
V5 tests, introduced `as any`, synthetic identity/coverage, automatic downgrade,
parallel materializer or temporary compatibility hack added by Final Closure.

The inherited complete tracked diff was reviewed: **6,750 lines / 30 file
sections**. The initial inventory contained 49 changed/untracked files; all
five untracked producer/contract source files were also read in that audit.
The tracked Final Closure delta against that captured diff was separately
reviewed, along with the new typed integration tests/helper.

The baseline hash comparison attributes only the three production files and
three test/helper files below to Final Closure, plus this report. Existing
Phase 1-8C edits were not reverted, reformatted or silently claimed as new.
No unrelated cleanup, dependency changes or commit was made.

## 18. FILE MODIFICATI

Only Final Closure:

| File | Symbols/change | Reason / Phase 8 criteria | Associated tests |
|---|---|---|---|
| [app.ts](../src/server/app.ts) | Exported Fastify instance; direct-entry listener guard; normalized `functionalTestProfileConfig` | Real-route testability without a listening service; correct portable profile/fingerprint; 2, 8, 9 | P, F |
| [RefinementFSM.ts](../src/orchestration/RefinementFSM.ts) | Actual semantic targets and Reviewer parents; three obsolete blocker registrations removed | Recoverable calls must not create skipped semantic ordinals or orphan Reviewer records; 10-15, 40 | P recovery/refinement; R; frozen runtime suites |
| [ArtifactPersistenceInvariants.ts](../src/telemetry/ArtifactPersistenceInvariants.ts) | Amended snapshot binding; reuse existing Oracle validators; finalization/availability checks; autonomous-success final hash check | Reject contradictory evidence before write; preserve genuine rollback failures; 7-9, 18-21, 27-28, 31 | F invalid boundaries, availability, rollback; R/I/S |
| [PlannedExecutionV5Persistence.test.ts](../tests/PlannedExecutionV5Persistence.test.ts) | 7 actual-route integration tests | Both modes, Reviewer refinement, failure recovery, CREATE and explicit flapping blocker | Mandatory new suite |
| [Phase8FinalClosure.test.ts](../tests/Phase8FinalClosure.test.ts) | 27 persistence/finalization/legacy boundary tests | Invalid saves, read/parser, availability, human finalization and second blocker | Mandatory new suite |
| [PlannedV5Execution.ts](../tests/helpers/PlannedV5Execution.ts) | Shared isolated real-route/Git/subprocess harness | Reuse setup across the two suites; controlled external boundaries only | P, F |
| [PHASE_8_FINAL_CLOSURE_REPORT.md](./PHASE_8_FINAL_CLOSURE_REPORT.md) | This report | Required evidence, guard audit and all 49 criteria | Documentation only |

No further changes to the V5 contract/type files or storage writer were made.

## 19. TEST RESULTS

Final commands:

| Command | Result | Suites | Tests | Failed |
|---|---|---:|---:|---:|
| `npm run build` | PASS | - | - | 0 |
| `npm run build:client` | PASS | - | - | 0 |
| `node --experimental-vm-modules node_modules\jest\bin\jest.js --runInBand --silent --runTestsByPath <all 26 suites below> --json --outputFile=<session results>` | PASS | 26 | 311 | 0 |
| `git diff --check` | PASS | - | - | 0 |

The final Jest run completed in 217.103 seconds, with 0 pending/skipped tests.
The final two-suite focused check separately passed all 34 new tests.

| Required suite | Result | Tests | Failures |
|---|---|---:|---:|
| Phase8CBuildEvidence | PASS | 15 | 0 |
| StoredRunV5Representability | PASS | 62 | 0 |
| StoredRunV5Materialization | PASS | 2 | 0 |
| TelemetryStorageV5 | PASS | 8 | 0 |
| ReplayV5 | PASS | 1 | 0 |
| ArtifactV5Invariants | PASS | 15 | 0 |
| ArtifactPersistenceInvariants | PASS | 2 | 0 |
| VerificationInvariants | PASS | 24 | 0 |
| PatchProvenanceRuntime | PASS | 19 | 0 |
| OracleAvailabilityRuntime | PASS | 14 | 0 |
| TerminalStateRuntime | PASS | 9 | 0 |
| RefinementFSMFailureBoundaries | PASS | 3 | 0 |
| RefinementFSMLimits | PASS | 5 | 0 |
| CreateScopeRuntime | PASS | 19 | 0 |
| ReplicationIdentityAssignment | PASS | 8 | 0 |
| ReplicationIdentityPropagation | PASS | 3 | 0 |
| OutcomeFinalizationSeparation | PASS | 4 | 0 |
| TelemetryStorage | PASS | 5 | 0 |
| TelemetryStorageV2 | PASS | 1 | 0 |
| TelemetryStorageOracleDuration | PASS | 10 | 0 |
| TelemetryStorageLegacyComparability | PASS | 8 | 0 |
| ArtifactSchemaEvolution | PASS | 8 | 0 |
| ArtifactV3IssueSpecProvenance | PASS | 6 | 0 |
| BuildSyntaxOracleInvariants | PASS | 26 | 0 |
| PlannedExecutionV5Persistence | PASS | 7 | 0 |
| Phase8FinalClosure | PASS | 27 | 0 |

Warnings: existing Node experimental VM modules and ts-jest TS151002/NodeNext
configuration warnings; Git LF/CRLF notices during diff inspection. No
configuration was changed to suppress them. The error logs for both explicit
contract-blocker probes are expected, asserted failures of the product path,
not failed Jest assertions.

Failure classification during the work:

| Observation | Classification | Final disposition |
|---|---|---|
| Actual route's absolute cwd rejected before V5 write | FIXED BY PHASE 8 FINAL CLOSURE | Relative persisted profile cwd, unchanged execution cwd |
| Recovered model/extraction call breaks semantic sequence/Reviewer parent | FIXED BY PHASE 8 FINAL CLOSURE | Correct collection parent/target, no new semantic record |
| Verified candidate + rollback failure rejected by final-hash invariant | FIXED BY PHASE 8 FINAL CLOSURE | Autonomous success required for final verified hash |
| Contradictory Oracle/snapshot/finalization evidence admitted | FIXED BY PHASE 8 FINAL CLOSURE | Reuse frozen evidence/identity/finalization semantics |
| Initial new tests exceeded Jest's 5-second default | FIXED BY PHASE 8 FINAL CLOSURE | Local 60-second timeout for real subprocess integration |
| Initial new test type errors | FIXED BY PHASE 8 FINAL CLOSURE | Proper JSON/config and repository domain types, no casts |
| Initial legacy test expected V1 observed comparability / used V5-only aggregate availability assumptions | OBSOLETE FIXTURE | Use actual unavailable-usage source and frozen V1 comparability expectation; legacy code unchanged |
| Flapping PASS rejection has no frozen persistence representation | CONTRACT BLOCKER | Reproduced, not bypassed |
| Candidate-less human override commits but finalization cannot persist | CONTRACT BLOCKER | Reproduced, not bypassed |

No unresolved failing command, new regression, omitted required suite or
silent suite substitution remains. The two contract blockers remain despite
the passing regression command.

## 20. END-TO-END PROOF

P starts with `POST /api/tasks/:id/execute`, not a manually constructed
`StoredRunV5`. The actual route creates its planner/FSM/agents/configuration,
reads pre-run sources, invokes the model, evaluates/apply/verifies/rolls back,
collects records and calls the real canonical save pipeline.

Assertions inspect the schema-5 file and its filename, replication getter and
planned identity, public result run ID, profile/fingerprint, RAW/APPLIED/hash,
Build observations, terminal state, repeated getRun equality, unchanged bytes
and unchanged execution call counts. The CREATE and refinement scenarios use
the same route. F exercises the existing approval mechanism and legacy readers.

P also demonstrates exactly where the end-to-end promise fails for flapping;
F demonstrates the candidate-less Human-Augmented failure after a real commit.
Neither is concealed by manually filling an artifact.

## 21. REGRESSION CHECK

All 277 inherited tests in the mandatory 24-suite matrix still pass, together
with 34 new tests, for 311 total. B1-B5 scenarios remain represented as in 8C;
the three removed blocker registrations do not affect real validation.
Backend/client builds pass, and V1-V4/pre-amendment V5 compatibility checks pass.

The newly discovered flapping and candidate-less human histories are
pre-existing Phase 8 closure gaps, not introduced behavioral regressions.
They prevent the universal persistence/replay freeze.

## 22. DEFERRED ITEMS

- PHASE 9
- PHASE 10
- PHASE 11
- PHASE 12
- PHASE 13
- PHASE 14

None was started. Neither Phase 8 blocker is deferred to these phases.

## 23. SCOPE CHECK

| Question | Answer |
|---|---|
| Phase 1-8C semantics changed? | NO |
| experimentV5.ts changed further? | NO |
| V5 invariants changed further? | YES |
| Canonical materializer unique? | YES |
| Planned execution writes V5? | YES, for represented histories |
| Planned execution writes V4? | NO |
| Silent downgrade exists? | NO |
| Replication identity regenerated? | NO |
| Synthetic Build coverage exists? | NO |
| Synthetic gate observation exists? | NO |
| Synthetic candidate exists? | NO |
| Synthetic attempt exists? | NO |
| Synthetic semantic iteration exists? | NO |
| Build evidence roundtrip complete? | YES, all specified B1 cases |
| Gate observation roundtrip complete? | NO, flapping history cannot be saved |
| Patch Provenance roundtrip complete? | NO, flapping history cannot be saved |
| Availability roundtrip complete? | YES, tested represented histories |
| Human-Augmented roundtrip complete? | NO, missing autonomous candidate owner |
| CREATE roundtrip complete? | YES |
| Replay deterministic? | YES |
| Replay re-executes model? | NO |
| Replay re-executes Build? | NO |
| Replay re-executes applicability? | NO |
| Replay re-applies patch? | NO |
| Old V5 compatible? | YES |
| Legacy V1-V4 changed? | NO |
| Obsolete Phase 8 blockers remain? | NO; two genuine contract boundaries remain |
| Phase 8 TODO/FIXME blockers remain? | NO |
| Analytics changed? | NO |
| Frontend changed? | NO |
| Pairing changed? | NO |

The YES for further invariant changes is limited to the validation corrections
in sections 7/9/11/12: existing snapshot identity, observed Oracle evidence,
availability, finalization and autonomous-success semantics. No type field,
outcome, terminal state, counter, replication/gate policy or fingerprint
definition changed. Flapping rejection rules and candidate-less human
provenance were not broadened. No analytics formulas, aggregateMode,
toSummary, buildPairs, denominator or frontend source was touched.

## 24. COMPLETENESS CHECK

| # | Criterion | PASS/FAIL/BLOCKED | Evidence |
|---|---|---|---|
| 1 | Canonical V5 materializer unique | PASS | Single storage materializer; full diff/source audit |
| 2 | Real planned execution path writes V5 | PASS | P actual route, both modes |
| 3 | Real planned execution path does not write V4 | PASS | P legacy-writer spy; schema-5 file |
| 4 | No silent downgrade | PASS | Invalid-save and both blocker probes fail explicitly |
| 5 | Replication identity roundtrip | PASS | P plus assignment/propagation suites |
| 6 | runId stable | PASS | Public result, metadata/session, filename, replay and F finalization |
| 7 | Timestamp stable | PASS | P/F repeated read and both V5 finalization variants |
| 8 | Config fingerprint correct | PASS | Actual route normalized config; F fingerprint/config mutation |
| 9 | Fixture snapshot pre-run correct | PASS | P repair/CREATE; F tamper rejection and filesystem-independent read |
| 10 | Coder invocations complete | PASS | P actual calls/recovery and R model/extraction/usage cases |
| 11 | Reviewer invocations complete | PASS | P actual Reviewer/usage and recovered-call parent |
| 12 | Attempts complete | FAIL | Flapping call 2 has no persisted attempt; P blocker |
| 13 | Candidates complete | FAIL | Flapping PASS rejection cannot be represented under frozen invariant |
| 14 | Gate observations complete | BLOCKED | Flapping observation cannot roundtrip without its attempt owner |
| 15 | Semantic iterations complete | PASS | Actual semantic events only, recovery/refinement/R/B4; no fake flapping iteration |
| 16 | Patch Provenance complete | BLOCKED | Flapping provenance cannot be archived without representable candidate |
| 17 | Build evidence complete | PASS | C/R complete/incomplete/empty/unavailable/errors/CREATE |
| 18 | Oracle observations complete | PASS | R/P/F statuses, relationships and evidence consistency |
| 19 | Zero vs unavailable preserved | PASS | F zero observed Semgrep vs unavailable and unavailable aggregate duration |
| 20 | Token availability preserved | PASS | F real inference zero usage vs absent usage; R failure cases |
| 21 | Terminal state preserved | BLOCKED | Represented cases pass; flapping UNRESOLVED cannot roundtrip |
| 22 | B2 preserved | PASS | R PASS -> application failure, null APPLIED/hash |
| 23 | B4 preserved | PASS | R UNRESOLVED with zero synthetic semantic iterations |
| 24 | B5 preserved | PASS | R Build/Semgrep blocking relationships |
| 25 | B1 represented by amended contract | PASS | C/R, real Build subprocess protocol |
| 26 | B3 represented by amended contract | PASS | R first/second errors/exceptions and normalization exception |
| 27 | Final verified hash correct | PASS | P/R success/failure, F both-mode rollback failure |
| 28 | Finalization does not rewrite autonomous history | PASS | F actual human finalization and old V5 update |
| 29 | Human-Augmented roundtrip verified | FAIL | Success-owner case passes; candidate-less authorized override commits but cannot persist |
| 30 | CREATE roundtrip verified | PASS | P real Git/Build/Test/rollback/read and mutation-free replay |
| 31 | Invalid history rejected before write | PASS | F 13 corruption boundaries, empty destination/no temp/fallback |
| 32 | Atomic write preserved | PASS | Existing validate -> temp -> rename; filename/write/no-output tests |
| 33 | Read/parser amended V5 correct | PASS | P/F/R/I discriminators, malformed data and faithful typed reads |
| 34 | V5 pre-amendment compatible | PASS | F successful old coverage/read/bytes/finalization, I/S |
| 35 | Replay deterministic | PASS | P/R/F repeated deep equality and byte checks |
| 36 | Replay no re-execution | PASS | P/R/F model/Oracle/Git/normalization call counts unchanged |
| 37 | V1-V4 read-only | PASS | F each schema: getRun/listRuns/comparability and byte equality |
| 38 | No legacy auto-upgrade | PASS | F version preservation, no V5 observation injection |
| 39 | Shared StoredRun typing includes V5 where required | PASS | PersistedStoredRun includes V5; explicit legacy analytics narrowing retained |
| 40 | No obsolete materialization blockers | PASS | Three redundant registrations removed; remaining genuine bug not concealed |
| 41 | No Phase 8 TODO/FIXME blockers | PASS | Scoped source/test audit; genuine blockers documented explicitly |
| 42 | Backend build PASS | PASS | npm run build |
| 43 | Client build PASS | PASS | npm run build:client |
| 44 | Complete final regression matrix PASS | PASS | 26 required suites, 311 passed, 0 failed/pending |
| 45 | No new regression | PASS | All 277 inherited tests pass; blocker tests expose inherited gaps |
| 46 | git diff check PASS | PASS | git diff --check, no whitespace errors |
| 47 | Analytics untouched | PASS | Baseline hash/diff separation; formulas/consumers not edited |
| 48 | Frontend untouched | PASS | No frontend source edits; client build passes |
| 49 | Pairing untouched | PASS | No pairing/replica-selection/statistical changes |

Totals: **43 PASS, 3 FAIL, 3 BLOCKED**. Passing tests do not override these
failed/blocked completion criteria.

## 25. FINAL STATUS

BLOCKERS:

1. **Flapping rejection before apply.** Real Multi-Agent execution produces
   applicability PASS and then `REFINEMENT_STAGNATION` without application.
   The frozen candidate/attempt rules permit neither this rejection
   combination nor omission of its real Coder call. Persistence correctly
   fails closed; attempts/candidate/gate/provenance/terminal roundtrip remain
   incomplete. Reusing an application-failure category or inventing APPLIED/
   semantic records would falsify history. The guard was not bypassed and no
   new rejection semantics were introduced.
2. **Human override without autonomous candidate.** The existing route
   authorizes human approval after a failed autonomous extraction. The real
   approval commit succeeds, but candidate-owned human provenance has no
   autonomous owner, so finalization cannot be persisted. The explicit 500/
   committed response and unchanged archive are reproduced. Creating a fake
   autonomous candidate or introducing another provenance location is outside
   this frozen closure; no such change was made.

No V6, new outcome/counter/policy or further contract amendment was introduced.
No Phase 9 or Phase 8D was started.

PHASE 8 STATUS: INCOMPLETE
