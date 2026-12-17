# PHASE 8B RESUME - FINAL REPORT

## 1. FROZEN BASELINE CONFIRMATION

This report covers only the resume, starting from the existing dirty worktree.
Phases 1-8A, B4 and B5 were not reopened. The V5 types, analytics, frontend,
pairing and replication policy were not modified in this resume. Pre-existing
worktree changes were retained. Phase 8 remains incomplete; Phase 9 was not started.

## 2. BLOCKER CLASSIFICATION MATRIX

| Blocker | Classification A/B/C/D | Evidence | Resolution | Status |
|---|---|---|---|---|
| B1 command PASS without coverage | D | Arbitrary command configuration and process output have no authoritative coverage protocol; V5 PASS requires observed coverage | Reject before write; do not relabel command PASS | CONTRACT BLOCKER |
| B2 applicability PASS followed by apply failure | B | Candidate provenance is nullable; CANDIDATE_REJECTED exists; rejection validation already admits PATCH_APPLICATION_FAILURE | Narrow invariant correction and emission of the actual failed-application candidate/attempt | CLOSED |
| B3 A structural/scope FAIL | A | Completed FAIL and RAW provenance already available | Existing wiring retained; runtime/save/read/replay tested | CLOSED |
| B3 B applicability FAIL | A | Completed FAIL already yields CANDIDATE_REJECTED | Existing wiring retained; roundtrip tested | CLOSED |
| B3 C normalization success, second FAIL | A | RAW, NORMALIZED and completed second FAIL available | Existing wiring retained; roundtrip tested | CLOSED |
| B3 D normalization returns null | A | Initial FAIL exists; null means no normalized patch was obtained | Existing rejection retained; roundtrip tested | CLOSED |
| B3 D normalization throws | A | Initial FAIL, RAW and terminal normalization exception really exist | Record the observed rejection before propagating the exception | CLOSED |
| B3 E exception before first result | D | Extracted RAW exists but no applicability result; every invocation needs an attempt and candidate provenance has no independent container | Explicit pre-write refusal | CONTRACT BLOCKER |
| B3 E exception during second applicability | D | RAW and NORMALIZED exist, but no second result; candidate has one PASS/FAIL slot, not a gate-event history | Explicit pre-write refusal | CONTRACT BLOCKER |
| B3 F applicability EXECUTION_ERROR | D | GitManager genuinely emits it; CandidateV5 only admits PASS/FAIL and observations belong to semantic iterations | Explicit pre-write refusal without a fabricated candidate/iteration | CONTRACT BLOCKER |

A means missing runtime evidence wiring, B an over-restrictive invariant, C an
invalid runtime state, and D a contract blocker. Rows classified A and already
wired required tests, not another runtime implementation. No row has a hybrid
classification.

## 3. B1 BUILD COVERAGE

The frozen invariant requires an observed PROJECT_WIDE or FILE_MANIFEST proof,
normalized nonempty required/covered file sets, all changed files in both sets,
and exit code zero. FILE_MANIFEST also requires a manifest hash.

The inspected path is:
[BuildSyntaxOracle](../src/verification/BuildSyntaxOracle.ts) ->
[BuildOracleConfig](../src/inference/BuildOracleConfig.ts) ->
[ProcessRunner](../src/verification/ProcessRunner.ts) ->
[RefinementFSM](../src/orchestration/RefinementFSM.ts) ->
[TelemetryStorage](../src/telemetry/TelemetryStorage.ts).

Configuration contains command, args, optional cwd, timeout and environment
allow-list, not a covered-file declaration or an adapter for interpreting compiler
manifests. ProcessRunner returns execution/output evidence, not compiler input
provenance. BuildSyntaxOracle does not produce coverage. Fixture target/test files
define required task scope; they do not prove which files the command checked.
Candidate changed files, including CREATE files, likewise do not prove compilation.
Unstructured stdout cannot be interpreted as a file manifest without an
authoritative compiler/profile protocol.

No automatic coverage derivation was added. Command success remains PASS at
runtime; persistence refuses it rather than inventing proof or relabeling it.
Build NOT_AVAILABLE receives the existing explicit unavailable-coverage mapping.

Tests execute actual Node commands for PASS, FAIL and missing-command execution
error, and omit configuration for NOT_AVAILABLE. A CREATE candidate is also
blocked after command success without proof. The canonical materializer still
rejects coverage-less PASS if its runtime blocker list is removed in an adversarial
test. Incomplete required/covered sets are rejected by invariant tests.

**Not demonstrated:** production PASS with real complete coverage, CREATE
included/excluded in a real compiler manifest, and production coverage
save/read/replay. These remain BLOCKED, not successful tests. Existing complete
coverage contract fixtures are schema tests, not evidence that production captured
a real compiler manifest. No synthetic manifest or compile proof was added to
make these paths appear complete.

## 4. B2 APPLY FAILURE

An extracted selected patch is a technical candidate before apply, not proof of
successful application. CandidateV5 describes an evaluated candidate;
PatchProvenanceV5 permits APPLIED/hash to be null.

Answers to the frozen-contract questions:

1. The selected, applicability-evaluated patch is already a candidate.
2. Candidate is not synonymous with successfully applied candidate.
3. Existing CANDIDATE_REJECTED plus PATCH_APPLICATION_FAILURE represents rejection
   during application; no new outcome is necessary.
4. Applicability PASS, RAW/NORMALIZED present and APPLIED null can coexist when
   the linked attempt records that actual application failure.
5. The old invariant incorrectly inferred application from applicability PASS.
6. The frozen nullable provenance does not require APPLIED for this rejected
   candidate.

Both modes now emit the observed Coder invocation, one real rejected attempt and
one candidate with applicability PASS. RAW/NORMALIZED remain intact. APPLIED,
appliedPatchHash and finalAutonomousVerifiedPatchHash remain null; applyMode remains
the existing NOT_APPLICABLE value on failed apply. No semantic iteration is
created. Terminal policy still yields INFRASTRUCTURE_ERROR with the original
PATCH_APPLICATION_FAILURE and termination reason.

Raw and normalized cases pass save/read/read-only replay in both modes. Negative
tests reject a false rejection category, an applied outcome, partial APPLIED hash,
a verified hash, wrong provenance hashes and an out-of-scope selected patch.
No V5 contract change is needed.

## 5. B3 APPLICABILITY ERROR MATRIX

Here "attempt blocked" means a real technical budget attempt occurred, but the
frozen persisted record combination is unavailable; the entire save is refused.
It does not mean the runtime did not consume an attempt.

| Scenario | Invocation | Attempt | Candidate | Provenance | Outcome | Terminal | Representable |
|---|---|---|---|---|---|---|---|
| Structural/scope FAIL | CANDIDATE_EXTRACTED | One | One FAIL | RAW | CANDIDATE_REJECTED | UNRESOLVED | YES |
| Applicability FAIL | CANDIDATE_EXTRACTED | One | One FAIL | RAW | CANDIDATE_REJECTED | UNRESOLVED | YES |
| Normalization success + second FAIL | CANDIDATE_EXTRACTED | One | One FAIL | RAW + NORMALIZED | CANDIDATE_REJECTED | UNRESOLVED | YES |
| Normalization returns null | CANDIDATE_EXTRACTED | One | One initial FAIL | RAW, NORMALIZED absent | CANDIDATE_REJECTED | UNRESOLVED | YES |
| Normalization throws | CANDIDATE_EXTRACTED | One | One initial FAIL | RAW, NORMALIZED absent | CANDIDATE_REJECTED; terminal error separate | INFRASTRUCTURE_ERROR / UNKNOWN_FAILURE | YES |
| Exception before first applicability result | CANDIDATE_EXTRACTED | Blocked | None fabricated | RAW retained in FSM | No completed applicability result | INFRASTRUCTURE_ERROR / ORACLE_EXECUTION_FAILURE | NO |
| Exception before second applicability result | CANDIDATE_EXTRACTED | Blocked | None fabricated | RAW + NORMALIZED retained in FSM | Second result absent | INFRASTRUCTURE_ERROR / ORACLE_EXECUTION_FAILURE | NO |
| Applicability EXECUTION_ERROR | CANDIDATE_EXTRACTED | Blocked | None fabricated | RAW retained in FSM | Observed EXECUTION_ERROR | INFRASTRUCTURE_ERROR / ORACLE_EXECUTION_FAILURE | NO |

Normalization exception preserves the actual first FAIL as the attempt rejection,
not as a fictitious normalization result. The original terminal exception is
retained independently in session.failure and terminationReason. Counters, retry
behavior and terminal categories did not change.

## 6. B4 REGRESSION

Model failure, extraction failure and technical rejection/exhaustion pass the
required regressions. Runtime roundtrips also confirm zero semantic iterations
for pre-semantic outcomes. No placeholder iteration was introduced.

## 7. B5 REGRESSION

Build FAIL and Build EXECUTION_ERROR retain blockedBy=BUILD_SYNTAX on Semgrep and
Functional Test; neither downstream oracle is invoked. Both modes roundtrip.
Semgrep EXECUTION_ERROR retains blockedBy=SEMGREP and does not invoke tests.
Semgrep FAIL does invoke Functional Test under the existing policy; it is not
reclassified as an execution error or made into a new blocking condition.
Semgrep-related production roundtrips remain subject to B1 if Build returned PASS
without coverage; their runtime blocking behavior is tested independently.

## 8. FILE MODIFICATI

Only the following files were edited in this resume, beyond inherited changes:

| File | Symbols | Blocker / reason | Validation |
|---|---|---|---|
| [RefinementFSM](../src/orchestration/RefinementFSM.ts) | recordApplicableCandidate, recordApplicationFailure, evaluateTechnicalCandidate, gate catch paths | B2 actual application rejection; B3 retain initial rejection on normalization exception | Representability and provenance suites |
| [ArtifactPersistenceInvariants](../src/telemetry/ArtifactPersistenceInvariants.ts) | assertV5CounterAndProvenance, assertV5SemanticIterations | B2 separate applicable from applied; narrow failed-application branch | Positive roundtrips and negative mutation tests |
| [StoredRunV5Representability](../tests/StoredRunV5Representability.test.ts) | scenario matrix and execute harness | B1-B5 runtime/materializer/reader coverage in both modes | 42 tests |
| [PatchProvenanceRuntime](../tests/PatchProvenanceRuntime.test.ts) | application and normalization failure assertions | Replace obsolete blocker expectations with observed records | 19 tests |
| [ArtifactV5Invariants](../tests/ArtifactV5Invariants.test.ts) | incomplete required/covered-file cases | B1 strict coverage boundary | 14 tests |
| [This report](PHASE_8B_RESUME_FINAL_REPORT.md) | Formal report | Contract evidence, classifications, verification and remaining limitations | Documentation-only |

## 9. INVARIANT CHANGES

B2 is classification B. Local changes only:

| Previous rule | Corrected rule | Positive evidence | Negative boundary |
|---|---|---|---|
| Every rejected attempt requires applicability FAIL | PATCH_APPLICATION_FAILURE rejection requires the actually observed PASS; other rejections still require FAIL | Raw/normalized failed-apply roundtrips | False rejection category rejected |
| Every candidate PASS requires APPLIED | Only a linked application rejection may have APPLIED/hash null | Existing nullable provenance plus existing rejection category | Partial/verified hash, wrong hash, scope escape and false applied outcome rejected |
| Every candidate PASS requires a semantic iteration | Only actually applied candidates require semantic iteration; semantic links explicitly require APPLIED | Failed apply has zero semantic iterations | Existing applied candidates still require semantic history and matching attempt outcomes |

The new branch also requires no structural violations, an in-scope selected patch,
NOT_APPLICABLE applyMode, phase PATCH_APPLICATION, the same observed terminal
failure and INFRASTRUCTURE_ERROR. Hash/normalization, budgets, cardinalities,
scope and all other validation remain active. This is not general null acceptance.
B1, B3, B4 and B5 invariants were not relaxed in this resume.

## 10. RUNTIME WIRING CHANGES

| Actual origin | Capture | Propagation | Persistence fields | Test |
|---|---|---|---|---|
| applySelectedPatch throws after observed PASS | Both existing application catch paths | recordApplicationFailure links the selected candidate and its invocation | candidates, technicalAttempts.error/outcome; unchanged session failure | Both modes, RAW and NORMALIZED roundtrip |
| normalizeRejectedPatch throws after observed FAIL | Normalization catch before rethrow | recordRejectedCandidate preserves that initial result; outer catches no longer add an incorrect representability blocker | Candidate FAIL, RAW, rejected attempt; terminal normalization error in session | Both modes roundtrip |

No new field, enum, inference call, oracle invocation, retry or semantic iteration
was added. recordApplicableCandidate was renamed because applicability is not
application success.

## 11. FIXTURE ALIGNMENT

No further legacy fixture alignment was necessary. The inherited corrections in
TelemetryStorageOracleDuration, TelemetryStorageV2, ArtifactPersistenceInvariants,
TelemetryStorage and ArtifactV3IssueSpecProvenance were preserved; all five pass.
No V1-V4 fixture was converted to V5 and no suite was renamed in this resume.

Changed runtime test expectations are:

| Fixture | Field/value | Meaning | Classification |
|---|---|---|---|
| Failed normalized apply in PatchProvenanceRuntime | candidates=one PASS; technicalAttempts=one CANDIDATE_REJECTED with PATCH_APPLICATION_FAILURE; semanticIterations=[] | An application really failed after selection; no APPLIED data | FIXED BY PHASE 8B RESUME |
| Normalization exception in PatchProvenanceRuntime | candidates=one initial FAIL; technicalAttempts=one rejection with PATCH_NOT_APPLICABLE | Initial rejection really occurred before normalization failed | FIXED BY PHASE 8B RESUME |

These older unit fixtures do not record model usage, so their existing
"extracted candidate without observed model invocation" blocker remains.
The persistence matrix records observed zero-token invocations through the
tracker, with availability true; it does not pretend missing usage was observed.

## 12. PRODUCER REPRESENTABILITY

| Runtime outcome | V5 representable | Written as V5 | Rejected before write | Reason |
|---|---|---|---|---|
| Verified success with authoritative complete coverage | YES, contract-level | Not demonstrated by production runtime | N/A | Production proof source absent |
| Command PASS without coverage, including CREATE | NO | NO | YES | B1 |
| Incomplete Build coverage | NO | NO | YES by invariant | Changed file absent from required/covered set |
| Applicability PASS + failed apply | YES | YES | NO | B2 corrected |
| Structural/scope/applicability FAIL | YES | YES | NO | Completed rejection |
| Normalized second FAIL | YES | YES | NO | RAW/NORMALIZED + completed rejection |
| Normalization null/exception after FAIL | YES | YES | NO | Initial FAIL retained; terminal exception separate |
| Applicability first/second exception | NO | NO | YES | B3 missing independent gate-event representation |
| Applicability EXECUTION_ERROR | NO | NO | YES | Candidate cannot carry this observed status |
| Model/extraction failure | YES | YES | NO | Existing invocation/attempt outcomes |
| UNRESOLVED without semantic iteration | YES | YES | NO | Real technical rejection, no invented iteration |
| Build FAIL + downstream BLOCKED | YES | YES | NO | blockedBy=BUILD_SYNTAX |
| Build EXECUTION_ERROR + downstream BLOCKED | YES | YES | NO | Original status retained |
| Build NOT_AVAILABLE | YES | YES | NO | Explicit unavailable coverage |

## 13. ROUNDTRIP RESULTS

The matrix runs in BASELINE and MULTI_AGENT modes. For 13 representable scenarios
per mode it executes runtime -> canonical materializer -> invariant validation ->
atomic save -> getRun -> repeated read-only replay. It checks V5 schema, equality
of invocation/attempt/candidate/semantic records and preservation of terminal
failure/reason.

All 26 roundtrips pass, including B2 raw/normalized apply failure, B3
structural/scope/ordinary/normalized FAIL and normalization exception, B4 zero
semantic history, B5 Build FAIL/EXECUTION_ERROR and Build NOT_AVAILABLE.
Model, reviewer, applicability, normalization, apply, rollback and oracle call
counts do not increase during save/read/replay.

Seven blocked scenarios per mode are rejected before writing. Storage remains
empty, including no temporary files and no V4 artifact. Invalid B2 mutations
leave only the previously valid V5 artifact, with no additional final/temp file.
Atomic write implementation was not changed; these tests exercise pre-write
rejection, not every possible operating-system I/O failure.

Real-coverage production roundtrips and CREATE compiler-manifest inclusion/
exclusion remain BLOCKED by B1; they are not counted as passed roundtrips.

## 14. TEST RESULTS

Commands:

- `npm run build`: PASS.
- `npm run build:client`: PASS.
- `node --experimental-vm-modules node_modules\jest\bin\jest.js --runInBand --silent --json --outputFile <session-results> --runTestsByPath <all 22 paths below>`: PASS.
- `git diff --check`: PASS.

| Suite | Passed | Failed | Result |
|---|---:|---:|---|
| StoredRunV5Representability.test.ts | 42 | 0 | PASS |
| StoredRunV5Materialization.test.ts | 2 | 0 | PASS |
| TelemetryStorageV5.test.ts | 8 | 0 | PASS |
| ReplayV5.test.ts | 1 | 0 | PASS |
| ArtifactV5Invariants.test.ts | 14 | 0 | PASS |
| ArtifactPersistenceInvariants.test.ts | 2 | 0 | PASS |
| VerificationInvariants.test.ts | 24 | 0 | PASS |
| PatchProvenanceRuntime.test.ts | 19 | 0 | PASS |
| OracleAvailabilityRuntime.test.ts | 14 | 0 | PASS |
| TerminalStateRuntime.test.ts | 9 | 0 | PASS |
| RefinementFSMFailureBoundaries.test.ts | 3 | 0 | PASS |
| RefinementFSMLimits.test.ts | 5 | 0 | PASS |
| CreateScopeRuntime.test.ts | 19 | 0 | PASS |
| ReplicationIdentityAssignment.test.ts | 8 | 0 | PASS |
| ReplicationIdentityPropagation.test.ts | 3 | 0 | PASS |
| OutcomeFinalizationSeparation.test.ts | 4 | 0 | PASS |
| TelemetryStorage.test.ts | 5 | 0 | PASS |
| TelemetryStorageV2.test.ts | 1 | 0 | PASS |
| TelemetryStorageOracleDuration.test.ts | 10 | 0 | PASS |
| TelemetryStorageLegacyComparability.test.ts | 8 | 0 | PASS |
| ArtifactSchemaEvolution.test.ts | 8 | 0 | PASS |
| ArtifactV3IssueSpecProvenance.test.ts | 6 | 0 | PASS |
| **Total** | **215** | **0** | **22 suites PASS** |

No requested suite is missing. Warnings: Node experimental VM modules, ts-jest
TS151002 about NodeNext/isolatedModules, Git LF/CRLF normalization. No configuration
was changed merely to suppress warnings.

Intermediate failures were FIXED BY PHASE 8B RESUME: new test fixture finding
shape, expected storage filename, mutation/branch placement and stale unit-test
expectations during implementation. The initial Jest regex invocation did not
match Windows paths; the final command uses --runTestsByPath. No final test
failure remains. B1/B3 refused writes are expected CONTRACT BLOCKER tests, not
failed regressions.

## 15. REGRESSION CHECK

The mandatory matrix passes for Phases 1-8A surfaces, B4/B5, V1-V4 persistence,
identity propagation and outcome/finalization separation. Backend and client
builds pass. No new regression was observed in the requested validation scope.
This is not a claim that every unrelated repository test was executed.

## 16. SCOPE CHECK

| Question | Answer |
|---|---|
| experimentV5.ts changed? | NO |
| V5 contracts changed? | NO |
| V5 invariants corrected? | YES: B2 technical links and semantic eligibility in ArtifactPersistenceInvariants; narrow null-APPLIED rejection |
| V5 invariants weakened generally? | NO |
| Runtime evidence wiring added? | YES: RefinementFSM records actual application rejection and initial FAIL before normalization exception |
| Synthetic buildCoverage added? | NO |
| Synthetic attempts added? | NO |
| Synthetic candidates added? | NO |
| Synthetic semantic iterations added? | NO |
| Synthetic Oracle observations added? | NO |
| Silent V4 fallback added? | NO |
| Patch Provenance semantics changed? | NO |
| Counter semantics changed? | NO |
| Oracle states changed? | NO |
| Terminal policy changed? | NO |
| Replication policy changed? | NO |
| Analytics changed? | NO |
| Frontend changed? | NO |
| Pairing changed? | NO |

Answers refer to this resume, not the pre-existing dirty worktree.

## 17. CONTRACT BLOCKER CHECK

Are all legitimate runtime outcomes B1-B3 representable by the frozen V5
contract? **NO**.

1. **B1:** an arbitrary configured command legitimately succeeds without
   authoritative scope evidence. Frozen PASS requires observed complete coverage.
   The minimum versioned semantic extension is to represent command success and
   unavailable coverage independently (for example allowing the existing
   unavailable-coverage value alongside observed command PASS), with an explicit
   agreed verification/terminal interpretation. It must not be silently applied
   to frozen V5. Alternatively an approved authoritative compiler/profile
   evidence protocol can make particular commands provable; that does not make
   arbitrary command successes provable.
2. **B3 exceptions/EXECUTION_ERROR:** extraction and technical budget consumption
   legitimately occur even if applicability never returns a result or returns
   EXECUTION_ERROR. CandidateV5 has only PASS/FAIL, every invocation requires a
   technical attempt, non-model/extraction attempts require a candidate, and
   provenance/observations have no independent pre-semantic gate container.
   The minimum versioned structural extension is an independent technical-gate
   observation/provenance record linked to the real invocation/attempt, permitting
   no candidate, an observed EXECUTION_ERROR or an absent result with the original
   exception. It must distinguish first/second evaluation when normalization
   occurred. Existing ORACLE_EXECUTION_ERROR may be reused if its semantics are
   explicitly approved; no fictitious candidate or iteration is necessary.

Neither extension was applied: contracts are frozen and the user prohibited
automatic contract changes. B2 and normalization failure need no extension.

## 18. COMPLETENESS CHECK

| Criterion | Result |
|---|---|
| B1 definitive classification | PASS |
| B1 implemented/tested or documented blocker | PASS: D documented; real-coverage runtime positive tests BLOCKED |
| B2 definitive classification | PASS |
| B2 implemented/tested or documented blocker | PASS: B corrected |
| B3 per-scenario definitive classification | PASS |
| All representable B3 scenarios materialized/tested | PASS |
| B4 does not regress | PASS |
| B5 does not regress | PASS |
| No synthetic build coverage | PASS |
| No synthetic candidates/attempts | PASS |
| No synthetic iterations | PASS |
| No synthetic Oracle observations | PASS |
| No V4 fallback | PASS |
| Atomic writer preserved | PASS; pre-write rejection tested |
| Relevant persistence fixtures aligned | PASS; inherited alignment preserved |
| Backend/client builds | PASS |
| Mandatory regression matrix | PASS: 22 suites, 215 tests |
| No new regression | PASS within the required matrix |
| Frozen V5 contracts unchanged | PASS |
| Resume edits limited to scope | PASS; inherited changes not reverted |
| All legitimate B1-B3 outcomes persistable | BLOCKED |
| Real-coverage production/CREATE roundtrips | BLOCKED |

## 19. FINAL STATUS

BLOCKERS:
1. B1: legitimate Build command PASS without authoritative complete coverage.
2. B3: applicability first/second-result exceptions and observed EXECUTION_ERROR
   lack a faithful independent technical-gate representation in frozen V5.

PHASE 8B STATUS: INCOMPLETE
