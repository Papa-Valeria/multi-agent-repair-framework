# PHASE 8C - FINAL REPORT

## 1. AMENDMENT JUSTIFICATION

The two Phase 8B blockers were reverified against the current code:

- B1: BuildSyntaxOracle reports success of an executed configured command.
  BuildOracleConfig and ProcessRunner do not themselves prove its file scope.
  Pre-amendment persistence required complete coverage for every Build PASS.
- B3: GitManager can return applicability EXECUTION_ERROR, or throw before an
  evaluation returns. RAW and possibly NORMALIZED evidence exists, but no
  PASS/FAIL candidate necessarily exists. The old attempt/candidate cardinality
  and lack of an independent gate record made these legitimate histories
  unrepresentable.

Neither blocker can be solved faithfully by inventing FAIL, APPLIED, coverage,
an extra attempt or a semantic iteration. This amendment adds observations,
not new execution decisions.

## 2. SCHEMA VERSION DECISION

**V5 additive, explicitly discriminated amendment. schemaVersion remains 5.**

StoredRunV5.observationVersion is optional. Its absence selects the existing
pre-amendment validation, with no manufactured observations. Its value 1 selects
the amended rules and requires an explicit technicalGateObservations array.
Unknown versions and new observation fields without the discriminator are
rejected.

Old valid V5 remains readable, including old complete Build coverage. Old bytes
are not rewritten, migrated or supplemented during read. Old complete-coverage
assertions retain their old interpretation. New records do not pretend to be
old complete-coverage assertions.

## 3. CONTRACT CHANGES

| File / symbol | Before | After | Necessity / compatibility |
|---|---|---|---|
| types/experimentV5.ts: StoredRunV5 | No observation discriminator | Optional observationVersion: 1 and technicalGateObservations | Explicit opt-in; absence retains old rules |
| types/experimentV5.ts: TechnicalGateObservationV5 | Absent | ID, attempt number, sequence, representation, patch hash, structural violations, result or exception | Independent pre-semantic evidence |
| types/experimentV5.ts: TechnicalAttemptV5.patch | Absent | Optional existing PatchProvenanceV5 | Owns real provenance only when there is no candidate |
| types/experimentV5.ts: OracleObservationV5.buildEvidence | Absent | Optional BuildEvidenceV1, required for amended non-blocked Build | Separates execution from coverage; old buildCoverage unchanged |
| types/experimentV5Runtime.ts: V5RuntimeRecords | Old runtime record collection | Optional discriminator and observations | Materializer transports observed records, not inferred ones |
| types/domain.ts: BuildSyntaxOracleEvidence.buildEvidence | Absent | Optional BuildEvidenceV1 | Carries command-produced evidence through the real Oracle result |
| verification/BuildEvidence.ts: BuildEvidenceV1 | Absent | Version 1 with strict NOT_AVAILABLE / OBSERVED coverage union | Minimal versioned coverage dimensions |
| verification/BuildSyntaxOracle.ts: BuildSyntaxEvaluationParams.requiredFiles | Absent | Optional required-file list from the task/changed-file scope | Defines requirements, never coverage proof |

No attempt outcome enum, candidate enum, terminal category or Oracle status was
added. No existing required field was removed. The V5 contract and runtime
collection remain usable with pre-amendment contexts.

## 4. B1 BUILD EVIDENCE MODEL

### Execution and decision

The Oracle status and original execution evidence remain the command/control
dimension: command, arguments, cwd, exit code, timeout, output, truncation and
execution error.

For amended V5, Build PASS means successful configured command execution, as
the runtime already reported. It does **not** assert complete coverage.
Coverage is an independent observation. FAIL is not manufactured for unknown or
incomplete coverage. OracleDecision, refinement, counters and terminal precedence
were not changed. Consequently a run can converge after all configured gates
pass while explicitly reporting unavailable/incomplete Build coverage; consumers
must not reinterpret convergence as full coverage.

Pre-amendment Build PASS keeps the stronger legacy persistence requirement.
The discriminator prevents ambiguous reinterpretation.

### Coverage union

```
{ version: 1, coverage: { status: "NOT_AVAILABLE" } }

{ version: 1, coverage: {
    status: "OBSERVED",
    requiredFiles: [...],
    manifest: { files: [...] },
    manifestHash: "..."
} }
```

The OBSERVED list can be empty: that is observed empty coverage, not missing
coverage. Complete/incomplete is derived by set inclusion of requiredFiles in
manifest.files. There is deliberately no redundant complete, missingFiles,
coverageAvailable or compileProof field that could contradict the evidence.
Unsupported contradictory fields are rejected by the strict schema.

### Authoritative source: explicit tool protocol

A Build tool opting into the protocol emits exactly one stdout line:

```
BUILD_FILE_MANIFEST_V1 {"files":["src/example.ts"]}
```

The emitter's obligation is to list the actual files checked/compiled by that
execution, not desired target files or repository discovery. This is a
structured tool report, not a heuristic parser for general build logs.
Ordinary output, exit code zero, filenames in messages and absence of stderr
provide no coverage proof.

The framework preserves the report in the existing stdout evidence, validates
canonical relative paths and duplicates, and computes SHA-256 over UTF-8
JSON.stringify({files: manifest.files}), preserving reported file order.
The reader checks the hash and exact correspondence with the stored original
report. Truncated stdout cannot support observed coverage.

The trust boundary is the configured tool's explicit report, like other Oracle
evidence; this is not cryptographic attestation or independent reconstruction of
compiler activity. No generic inference engine for arbitrary build commands was
introduced.

No manifest was added to BuildOracleConfig. Thus no new configuration-manifest
fingerprint field is needed: command/arguments remain in the existing
fingerprint, while the actual output manifest is per-execution evidence.
B1.13 is conditional on a configured manifest and is not applicable.

Multiple, malformed or noncanonical reports are an explicit tool-protocol
EXECUTION_ERROR, retaining actual command exit code/output/truncation evidence.
They are not accepted as complete coverage or silently discarded.

### Required files and CREATE

Required files are the normalized union of task target files and candidate
changed files. They are requirements, never copied into manifest.files.
The invariant verifies this exact set. The command-produced report determines
coverage, including whether a new CREATE file was actually checked.

The roundtrip tests use a real subprocess tool that opens each configured input,
syntax-compiles its contents with JavaScript Function and emits only those
actual input files. CREATE files are written only by the controlled successful
apply step, then included or excluded from the command inputs. Models/Git are
controlled test doubles; FSM, Build subprocess, materializer, validation,
storage and reader are real.

## 5. B3 TECHNICAL-GATE OBSERVATION MODEL

Each TechnicalGateObservationV5 contains:

- evaluationId: unique within the run;
- technicalAttempt: reference to the existing consumed attempt;
- sequence 1 / RAW or sequence 2 / NORMALIZED;
- patchHash: the exact representation evaluated;
- structuralViolations observed at that evaluation;
- result: the complete returned APPLICABILITY result, or null;
- error: existing ExecutionFailure only for an exception before a result.

PASS, FAIL and EXECUTION_ERROR remain distinct. Result absence is not FAIL.
Execution-error reason evidence is mandatory. Exception evidence preserves
phase, category, message, original error name, iteration and Oracle, with no
stack serialization.

Observations reference attempts in one direction. The existing attempt's
candidateOrdinal links to a real candidate when present; its final evaluation
must match that candidate's applicability and provenance. No redundant
candidate-to-observation ID list was added.

For a gate failure without a candidate, the real attempt uses existing
ORACLE_EXECUTION_ERROR with candidateOrdinal null and owns the existing
PatchProvenanceV5 in patch. Candidate-owned provenance is not duplicated on
the attempt.

A second observation requires a first RAW FAIL and real NORMALIZED text/hash.
It consumes no extra attempt or invocation. An exception during second
evaluation preserves both observations and both patch representations without
forming a candidate.

Normalization exception still preserves the first observed rejection under
the Phase 8B solution; the later exception remains in the unchanged session
failure/termination history.

## 6. RUNTIME WIRING

### B1

Task/changed-file requirements -> BuildSyntaxOracle.evaluate.requiredFiles.
The original configured command is executed unchanged by ProcessRunner.
BuildSyntaxOracle captures its structured report from the actual result and
adds buildEvidence to that result. RefinementFSM copies it into the Build
observation. Absent report means explicit NOT_AVAILABLE coverage, not observed
zero coverage. The materializer transports it unchanged.

Missing configuration, execution errors and nonzero exits preserve existing
Oracle availability/decision behavior. The new reserved protocol has explicit
error handling, not a success-shaped coverage fallback.

### B3

evaluateTechnicalGate wraps the actual first/second calls. Results are captured
when returned; exceptions are recorded in the catch before propagation.
The first record uses RAW hash, the second NORMALIZED hash. Normalized provenance
is stored when normalization actually returns, before the second call.

The real failed attempt is recorded for EXECUTION_ERROR or an exception, without
a candidate. Existing outer terminal resolution remains authoritative; obsolete
representability blockers are removed only for cases the amendment now supports.

getV5RuntimeRecords supplies the discriminator, observations and actual
candidate-less provenance. TelemetryStorage's canonical materializer copies
these fields and validates before writing.

## 7. INVARIANTS

| Rule | Positive test | Negative test |
|---|---|---|
| New fields require observationVersion 1; old absence remains meaningful | Amended roundtrips and old V5 reads | Missing/unknown discriminator |
| Non-blocked amended Build has strict versioned evidence | PASS/FAIL/error/unavailable roundtrips | Missing proof/evidence, unsupported complete/compileProof fields |
| Unavailable coverage has no file/proof payload | No-report command PASS | Synthetic coveredFiles on unavailable |
| Observed coverage matches original report, hash and configured command | Real syntax-compilation subprocess | Wrong manifest/hash/source/required set |
| Empty/incomplete coverage is valid but distinguishable | Empty and partial subprocess input lists | Contradictory completeness fields rejected |
| Old and amended coverage cannot coexist on one amended observation | Separate old/new compatibility cases | BUILD_COVERAGE_AMBIGUITY boundary |
| Observation IDs and attempt references are real, ordered and unique | Both modes, one/two evaluations | Orphan, duplicate ID and duplicate sequence |
| First RAW precedes second NORMALIZED after FAIL | Normalization PASS/FAIL/error/exception | Second without first or normalized patch |
| Hash matches the actual evaluated representation | RAW/NORMALIZED roundtrips | Unknown patch hash |
| Missing result requires exception evidence | First/second exceptions | Result absent without error |
| EXECUTION_ERROR preserves result evidence | First/second execution errors | Error result without reason evidence |
| Candidate matches final observed PASS/FAIL | Normalized success/rejection and B2 | Candidate/result disagreement |
| No-candidate attempt owns real unapplied provenance | First/second error/exception | No APPLIED/verified provenance permitted |

The new paths are gated by the discriminator. Pre-amendment invariant branches,
budgets, candidate validity and B2/B4/B5 boundaries remain active.

## 8. B2/B4/B5 REGRESSION

- B2: observed applicability PASS, actual failed apply, rejected attempt,
  APPLIED/hash/final verified hash null, no semantic iteration, original terminal
  failure; raw/normalized roundtrips pass in both modes.
- B4: UNRESOLVED before semantic verification has no fabricated iteration;
  model/extraction failure and technical exhaustion regressions pass.
- B5: Build FAIL and required EXECUTION_ERROR preserve downstream BLOCKED and
  correct blockedBy. Semgrep EXECUTION_ERROR blocks Functional Test; Semgrep
  FAIL continues to execute it under the frozen policy.

No TerminalStatePolicy or OracleDecision implementation was modified.

## 9. MATERIALIZER / WRITE / READ / REPLAY

The flow is runtime capture -> V5RuntimeRecords -> canonical materializer ->
assertStoredRunV5Invariants -> unchanged atomic writer -> parse/read/replay.

The 27 runtime scenarios are exercised in BASELINE and MULTI_AGENT modes:
54 primary scenario roundtrips. The reader returns observations, provenance,
failure and terminal history exactly. Repeated reads are deep-equal.
Call-count checks prove no extra model, reviewer, Git, Build, applicability or
normalization execution during save/read/replay.

Malformed input is rejected on parse/read with no V4 fallback. Adversarial
writer tests verify rejection before write, including empty storage/no temp
artifact for invalid observed manifests. Existing atomic writer code is
unchanged; no claim is made to exhaustively simulate all operating-system
I/O failures.

V5 finalization updates preserve the added fields through the existing
spread-and-validate architecture; finalization semantics are unchanged.

## 10. PRE-AMENDMENT V5 COMPATIBILITY

Two forms are explicitly covered:

1. A semantically complete old V5 with Build PASS and existing complete coverage:
   written as an equivalent fixture, read twice, byte-for-byte unchanged.
2. The existing pre-amendment empty/failure replay context: no new discriminator
   or observations are added by the materializer/reader.

Old buildCoverage remains valid under the old rules. No buildEvidence or gate
observations are inferred. Reading performs no write or implicit migration.

## 11. LEGACY V1-V4

Legacy readers, comparability logic, schema-history policy and read-only
behavior were not changed. No Build evidence or gate observations are injected
into old artifacts. All required legacy suites pass. Existing worktree fixture
corrections were preserved; no legacy fixture was converted to V5.

## 12. FILE MODIFICATI

Only the following files were edited for Phase 8C; unrelated inherited worktree
changes were not reverted.

| File | Symbols | Blocker / reason | Validation |
|---|---|---|---|
| [types/experimentV5.ts](../src/types/experimentV5.ts) | StoredRunV5, TechnicalAttemptV5, TechnicalGateObservationV5, OracleObservationV5 | B1/B3 additive contract | V5 positive/negative/compatibility tests |
| [types/experimentV5Runtime.ts](../src/types/experimentV5Runtime.ts) | V5RuntimeRecords | B3 observed runtime transport | Runtime roundtrips |
| [types/domain.ts](../src/types/domain.ts) | BuildSyntaxOracleEvidence | B1 result transport only | Build/Oracle regressions |
| [verification/BuildEvidence.ts](../src/verification/BuildEvidence.ts) | BuildEvidenceV1, schemas, hash, observeBuildEvidence | B1 strict tool protocol | Phase8CBuildEvidence, representability |
| [verification/BuildSyntaxOracle.ts](../src/verification/BuildSyntaxOracle.ts) | evaluation params, evaluate | B1 actual output capture | Build invariants and real subprocess tests |
| [orchestration/RefinementFSM.ts](../src/orchestration/RefinementFSM.ts) | evaluateTechnicalGate, evaluateTechnicalCandidate, getV5RuntimeRecords, Build mapping and obsolete blockers | B1/B3 capture where events occur | Runtime, limits, terminal, CREATE and identity suites |
| [telemetry/TelemetryStorage.ts](../src/telemetry/TelemetryStorage.ts) | materializeStoredRunV5 | Copy discriminator/observations without reconstruction | Persistence/replay suites |
| [telemetry/ArtifactPersistenceInvariants.ts](../src/telemetry/ArtifactPersistenceInvariants.ts) | version guard, gate validation, amended Build validation, technical-attempt eligibility | B1/B3 conditional validation | Positive, malformed, old-V5 and legacy tests |
| [Phase8CBuildEvidence.test.ts](../tests/Phase8CBuildEvidence.test.ts) | Protocol suite | B1 tool output/error boundaries | 15 tests |
| [StoredRunV5Representability.test.ts](../tests/StoredRunV5Representability.test.ts) | Expanded scenario/negative matrix | B1/B3 newly representable histories; B2/B4/B5 | 62 tests |
| [ArtifactV5Invariants.test.ts](../tests/ArtifactV5Invariants.test.ts) | Pre-amendment fixture byte-preservation test | Compatibility without synthetic data | 15 tests |
| [ReplayV5.test.ts](../tests/ReplayV5.test.ts) | Explicit absence assertions | Old context stays old | 1 test |
| [PatchProvenanceRuntime.test.ts](../tests/PatchProvenanceRuntime.test.ts) | Updated error-observation and callback expectations | Replace obsolete blocker expectations | 19 tests |
| [OracleAvailabilityRuntime.test.ts](../tests/OracleAvailabilityRuntime.test.ts) | Explicit unknown-coverage expectation | Command PASS no longer rejected by obsolete B1 blocker | 14 tests |
| [This report](PHASE_8C_FINAL_REPORT.md) | Amendment specification and formal report | Reopenable contract/verification record | Documentation |

No changes to GitManager, BuildOracleConfig, ProcessRunner, TerminalStatePolicy,
OracleDecision, analytics, frontend or pairing were made in this phase.

## 13. TEST RESULTS

Final commands:

| Command | Result |
|---|---|
| npm run build | PASS |
| npm run build:client | PASS |
| node --experimental-vm-modules node_modules\jest\bin\jest.js --runInBand --silent --json --outputFile session-results --runTestsByPath [the 24 suite paths below] | PASS |
| Final targeted Jest run: --runTestsByPath tests\StoredRunV5Representability.test.ts tests\Phase8CBuildEvidence.test.ts | PASS: 77 tests, 0 failures; subset of the 277 distinct tests |
| git diff --check | PASS |

| Suite | Passed | Failed |
|---|---:|---:|
| Phase8CBuildEvidence.test.ts | 15 | 0 |
| StoredRunV5Representability.test.ts | 62 | 0 |
| StoredRunV5Materialization.test.ts | 2 | 0 |
| TelemetryStorageV5.test.ts | 8 | 0 |
| ReplayV5.test.ts | 1 | 0 |
| ArtifactV5Invariants.test.ts | 15 | 0 |
| ArtifactPersistenceInvariants.test.ts | 2 | 0 |
| VerificationInvariants.test.ts | 24 | 0 |
| PatchProvenanceRuntime.test.ts | 19 | 0 |
| OracleAvailabilityRuntime.test.ts | 14 | 0 |
| TerminalStateRuntime.test.ts | 9 | 0 |
| RefinementFSMFailureBoundaries.test.ts | 3 | 0 |
| RefinementFSMLimits.test.ts | 5 | 0 |
| CreateScopeRuntime.test.ts | 19 | 0 |
| ReplicationIdentityAssignment.test.ts | 8 | 0 |
| ReplicationIdentityPropagation.test.ts | 3 | 0 |
| OutcomeFinalizationSeparation.test.ts | 4 | 0 |
| TelemetryStorage.test.ts | 5 | 0 |
| TelemetryStorageV2.test.ts | 1 | 0 |
| TelemetryStorageOracleDuration.test.ts | 10 | 0 |
| TelemetryStorageLegacyComparability.test.ts | 8 | 0 |
| ArtifactSchemaEvolution.test.ts | 8 | 0 |
| ArtifactV3IssueSpecProvenance.test.ts | 6 | 0 |
| BuildSyntaxOracleInvariants.test.ts | 26 | 0 |
| **Total: 24 suites** | **277** | **0** |

No requested suite is missing. BuildSyntaxOracleInvariants is an additional
directly relevant regression suite. Pre-amendment compatibility tests are in
ArtifactV5Invariants and ReplayV5, not a substituted unrelated suite.

Acceptance coverage:

- B1.1-.9: command PASS unknown/complete/incomplete/empty coverage; FAIL,
  execution error, no config; CREATE included/excluded from actual tool inputs.
- B1.10-.12: strict malformed evidence and exact manifest/hash checks.
- B1.13: not applicable (no configured manifest); existing command/args fingerprint
  transport is unchanged.
- B1.14-.15: exact evidence roundtrip and unchanged Build call counts.
- B3.1-.16: first/second PASS/FAIL/EXECUTION_ERROR/exception; RAW/NORMALIZED hashes,
  normalization exception, one actual attempt, no fake candidate/iteration.
- B3.17-.21: orphan/ID/sequence/hash/provenance/result errors rejected,
  full observation roundtrip, no applicability/normalization re-execution.

Intermediate failures were OBSOLETE FIXTURE expectations that the old B1/B3
cases must be blocked; corrected under FIXED BY PHASE 8C. Callback expectations
were updated to reflect structural-evidence capture on both evaluations.
No final PRE-EXISTING, NEW REGRESSION, CONTRACT BLOCKER or OUT OF SCOPE test
failure remains in this validation matrix.

Warnings retained: Node experimental VM modules and ts-jest TS151002 concerning
NodeNext/isolatedModules. No tooling configuration was changed to suppress them.
Git LF/CRLF normalization warnings are environment-level, not diff-check failures.

## 14. REGRESSION CHECK

Required surfaces of Phases 1-8B pass: provenance, technical parity/budgets,
CREATE confinement, Oracle availability, terminal state, identity propagation,
outcome/finalization separation and V5 persistence/replay.
B2/B4/B5 pass without policy changes. V1-V4 suites pass. Backend and client
builds pass. No new regression was observed in the required/related suites;
this is not a claim that every unrelated repository test was run.

## 15. DEFERRED ITEMS

- DEFERRED - PHASE 9: analytics/formulas/denominators and interpretation of the
  new evidence in aggregates.
- DEFERRED - PHASE 10: frontend/dashboard/replay UI.
- DEFERRED - PHASE 13: pairing/replica selection/statistical balancing.
- Phases 11, 12 and 14 were not started.
- No unrelated test failure was found in the executed scope.

## 16. SCOPE CHECK

All answers concern this Phase 8C, not inherited worktree modifications.

| Question | Answer |
|---|---|
| schemaVersion changed? | NO |
| experimentV5.ts changed? | YES: new optional observation discriminator, gate record, candidate-less attempt provenance and Build evidence field |
| V5 amendment limited to B1/B3? | YES: only execution/coverage separation and independent technical evidence |
| Old valid V5 remains readable? | YES: old validator branch and explicit byte-preservation tests |
| Old V5 rewritten on read? | NO |
| Synthetic Build coverage introduced? | NO |
| Synthetic gate result introduced? | NO |
| Synthetic candidate introduced? | NO |
| Synthetic attempt introduced? | NO |
| Synthetic semantic iteration introduced? | NO |
| Counter semantics changed? | NO |
| Patch Provenance semantics changed? | NO |
| Oracle availability semantics changed? | NO |
| Terminal policy changed? | NO |
| Replication policy changed? | NO |
| Analytics changed? | NO |
| Frontend changed? | NO |
| Pairing changed? | NO |
| Replay executes Build? | NO |
| Replay executes applicability? | NO |
| Silent V4 fallback introduced? | NO |

The YES answers are implemented by experimentV5's optional fields and the
versioned invariant branch, documented in sections 3, 7 and 12; their impact
is new representability, not migration or decision-policy replacement.

## 17. CONTRACT BLOCKER CHECK

Can amended V5 faithfully represent B1 and B3 legitimate runtime events? **YES**.

Command success without coverage is explicit. Complete, partial and empty
observed reports are distinct from unavailable coverage. Technical errors and
absent results retain their real attempts/provenance without candidates.
No further contract extension is required for the specified B1/B3 events.

## 18. COMPLETENESS CHECK

| Criterion | Result |
|---|---|
| B1 command result and coverage distinct | PASS |
| Coverage unavailable representable | PASS |
| Complete coverage requires real evidence | PASS |
| Incomplete coverage representable | PASS |
| CREATE coverage verifiable | PASS |
| Build evidence persists and reads back | PASS |
| Independent B3 gate observation | PASS |
| First/second evaluations distinct | PASS |
| PASS/FAIL/EXECUTION_ERROR/absent result distinct | PASS |
| Exception evidence preserved | PASS |
| Legitimate attempt without candidate representable | PASS |
| No fake candidate | PASS |
| No fake iteration | PASS |
| Counter semantics unchanged | PASS |
| B2/B4/B5 preserved | PASS |
| Pre-amendment V5 readable | PASS |
| V1-V4 unchanged | PASS |
| Materializer/writer supports amendment | PASS |
| Reader/replay supports amendment | PASS |
| Replay executes no Build/applicability | PASS |
| Malformed amended V5 rejected | PASS |
| Unrelated contracts unchanged | PASS |
| Backend/client builds | PASS |
| Required tests | PASS |
| No new regression within executed matrix | PASS |
| Phase 8C edits limited to scope | PASS |

## 19. FINAL STATUS

PHASE 8C STATUS: COMPLETE
