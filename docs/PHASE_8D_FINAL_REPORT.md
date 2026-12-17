# PHASE 8D - FINAL REPORT

## 1. BLOCKERS RESOLVED

1. A real Multi-Agent candidate can pass applicability and then be rejected by the existing anti-flapping policy before application. It is now persisted as `CANDIDATE_REJECTED` with explicit pre-apply policy metadata, without pretending that technical acceptance failed.
2. Human finalization after extraction failure can now verify, commit and persist with zero autonomous candidates. The real approve route returns HTTP 200; the approved V5 artifact contains independent human provenance and still has an empty candidate list.

This report closes Phase 8D only. The historical [Phase 8 Final Closure report](PHASE_8_FINAL_CLOSURE_REPORT.md) remains unchanged and INCOMPLETE; that closure has not been resumed.

## 2. CONTRACT AMENDMENT

All persisted additions are in [experimentV5.ts](../src/types/experimentV5.ts).

| File / symbol | Before | After | Necessity | Compatibility |
|---|---|---|---|---|
| `experimentV5.ts` / `TechnicalAttemptV5.rejection` | Absent | Optional policy-rejection metadata | Distinguishes technical rejection from rejection after technical PASS | Absence retains existing attempt semantics |
| `experimentV5.ts` / `rejection.stage` | Absent | Literal `PRE_APPLY_POLICY` | Records rejection before apply | Required only when the optional new metadata exists |
| `experimentV5.ts` / `rejection.previousCandidateOrdinal` | Absent | Positive ordinal of the real earlier applied candidate | Identifies the repeated patch that triggered the observed policy | Not a human owner or sentinel; validated against existing history |
| `experimentV5.ts` / `HumanFinalizationV5` | No independent human record | Separate human-finalization interface | Human work must not require an autonomous candidate | Optional root record; old candidate-owned records remain supported |
| `experimentV5.ts` / `HumanFinalizationV5.owner` | Absent | Literal `HUMAN` | Explicit human ownership | No candidate ordinal or synthetic autonomous owner |
| `experimentV5.ts` / `HumanFinalizationV5.baseCommitHash` | Absent | Actual HEAD observed before finalization | Identifies the input base | Must equal the existing session initial HEAD |
| `experimentV5.ts` / `HumanFinalizationV5.patch` | Absent | Actual human diff verified and committed | Preserves the human change independently | Must equal the session final patch |
| `experimentV5.ts` / `HumanFinalizationV5.patchHash` | Absent | Existing `PATCH_HASH_V1` of that diff | Verifiable human-patch identity | Reuses the frozen hash algorithm |
| `experimentV5.ts` / `HumanFinalizationV5.verification` | Absent | Actual applicability, Build, Semgrep and Functional Test results | Preserves successful human verification | Reuses existing Oracle result types, invariants and decision logic |
| `experimentV5.ts` / `HumanFinalizationV5.commitHash` | Absent | Actual successful Git commit | Binds provenance to completed finalization | Must equal the existing session approval commit |
| `experimentV5.ts` / `StoredRunV5.humanFinalization` | Absent | Optional independent root record | Supports finalization with or without a candidate | Absence preserves historical candidate-owned human provenance |
| `TelemetryStorage.ts` / `StoredRunV5SaveContext.humanFinalization` | Absent | Optional observed human record | Allows the existing canonical materializer to preserve the addition | Existing callers need no argument |
| `TelemetryStorage.ts` / `updateRun` | Two arguments | Optional third human-provenance argument | Carries real route observations into V5 finalization | Existing two-argument finalization remains supported |

`schemaVersion` remains **5** and `observationVersion` remains **1**. The additions belong to the existing amended observation branch: they are optional and have unambiguous absence semantics. Artifacts without `observationVersion: 1` cannot silently acquire the new fields.

No top-level attempt outcome was introduced. The rejection reason, phase, message and recoverability reuse the existing `ExecutionFailure`; they are not duplicated in the new metadata.

Finalization status, initial HEAD, approval commit and rollback result retain their existing session fields. No timestamp is invented: the frozen runtime did not observe a separate human-finalization timestamp.

## 3. ANTI-FLAPPING MODEL

[RefinementFSM.ts](../src/orchestration/RefinementFSM.ts) records the real applicable candidate and its existing technical attempt when the existing stagnation branch rejects it.

- Candidate applicability stays PASS with its certified GIT/FUZZY mode.
- Attempt outcome is `CANDIDATE_REJECTED`; its error remains `REFINEMENT_STAGNATION`.
- Metadata identifies `PRE_APPLY_POLICY` and a real earlier applied candidate with the same selected patch hash.
- RAW/NORMALIZED provenance is retained; APPLIED, applied hash and final autonomous verified hash remain null.
- No extra apply, Oracle evaluation, Reviewer invocation or semantic iteration is created.
- The frozen policy still controls continuation and terminal UNRESOLVED/reason.

Real-route tests cover terminal rejection, recoverable rejection followed by convergence, and recoverable rejection followed by another terminal rejection. Intermediate events are distinguished by full failure identity, not merely by their shared failure category.

Baseline has no corresponding anti-flapping policy path; no impossible Baseline scenario was constructed.

## 4. HUMAN FINALIZATION MODEL

[app.ts](../src/server/app.ts) captures the actual human diff, base HEAD and four successful gate results. Only after the existing Git commit succeeds does it attach the actual commit hash and pass the record to storage.

With an autonomous candidate, the new root record is independent and the autonomous candidate is unchanged. Without a candidate, the same path succeeds with an empty candidate list. Neither case fabricates an autonomous owner.

Pending edits remain non-Human-Augmented. Failed pre-commit verification remains non-Human-Augmented and leaves HEAD unchanged.

## 5. BACKWARD COMPATIBILITY

- Pre-amendment V5 and 8C V5 remain readable without new rejection or human fields.
- Historical candidate-owned Human-Augmented finalization remains readable and supported by the existing two-argument finalization path.
- Old-artifact tests preserve their original observation discriminator and do not inject the new metadata during read or historical finalization.
- Repeated reads preserve bytes; no read-time migration or regeneration is introduced.
- V1-V4 formats, readers and existing finalization behavior are unchanged. Supplying the new V5-only record to a legacy update is explicitly rejected rather than silently discarded.
- The historical Final Closure report is byte-identical to the Phase 8D baseline.

## 6. MATERIALIZER / UPDATE PATH

There is still one canonical V5 materializer in [TelemetryStorage.ts](../src/telemetry/TelemetryStorage.ts).

Anti-flapping: FSM event -> runtime attempt/candidate records -> existing `saveRun` -> canonical materializer -> V5 invariants -> existing atomic writer -> read/replay.

Human finalization: actual approve route -> successful human gates -> successful Git commit -> `updateRun` with observed human record -> V5-only finalization update -> invariants -> existing atomic writer -> read/replay.

The canonical materializer conditionally preserves the optional human record; a dedicated test rematerializes the observed finalization through that same path. No second materializer or downgrade path exists.

The existing atomic writer is unchanged: destination selection, temporary-file write and rename remain intact. Invalid records fail validation before artifact writing.

## 7. INVARIANTS

[ArtifactPersistenceInvariants.ts](../src/telemetry/ArtifactPersistenceInvariants.ts) validates:

- Real candidate and attempt ownership; applicability and technical-gate PASS.
- Actual earlier applied equivalent patch, observed flapping feedback and matching failure event.
- Null APPLIED/final verified hash, known apply mode and no invented semantic verification.
- Coherent terminal failure/reason, without incorrectly treating intermediate recoverable rejections as terminal.
- Human owner, base/patch/hash/commit consistency and approved Human-Augmented state.
- Four required PASS gates in the frozen order, using existing Oracle invariants and decision logic; applicability identifies the human patch.
- No ambiguous combination of independent root provenance and historical candidate-owned human overrides.
- Autonomous-history and already-recorded human-provenance immutability during update.

Negative policy tests cover applicability FAIL, non-null APPLIED, verified hash, missing candidate, missing stage, self-reference, missing flapping evidence, missing cumulative feedback, synthetic semantic verification, invalid apply mode and wrong terminal relationship. Each is rejected both at parse and canonical pre-write boundaries.

Human negative tests cover incorrect patch/base/commit hashes, missing or contradictory verification, invalid owner, sentinel candidate ownership, unapproved/nonhuman state, missing provenance, unsupported observation branch and attempted history/provenance rewriting.

## 8. END-TO-END PROOF

[Phase8DFinalContractClosure.test.ts](../tests/Phase8DFinalContractClosure.test.ts) contains **20 passing tests** using the shared real-execution harness in [PlannedV5Execution.ts](../tests/helpers/PlannedV5Execution.ts).

The tests execute the actual Fastify execute/approve routes, real temporary Git repositories, actual Coder/Reviewer clients with controlled model responses, real applicability/apply/rollback operations, Build and Functional Test subprocesses, canonical storage and artifact validation. Semgrep remains the harness's explicitly controlled Oracle boundary, not a claim of an installed external Semgrep process.

The two former-blocker tests in [PlannedExecutionV5Persistence.test.ts](../tests/PlannedExecutionV5Persistence.test.ts) and [Phase8FinalClosure.test.ts](../tests/Phase8FinalClosure.test.ts) now require successful V5 persistence rather than accepting a blocker.

A separate test causes a real OS write error at the persistence boundary after a successful Git commit. The API correctly returns HTTP 500 with `committed: true` and the real commit hash; HEAD remains committed and the archive stays byte-identical. No rollback is invented. This general I/O boundary is intentionally not redesigned.

## 9. COUNTER REGRESSION

- Terminal two-candidate flapping: 2 Coder invocations, 2 technical attempts, 2 candidates, 2 technical-gate observations, 1 semantic iteration, 1 Reviewer invocation and 1 apply.
- Rejection followed by convergence: 3 attempts/candidates, semantic candidate ordinals 1 and 3 only, and 2 applies.
- Repeated rejection ending UNRESOLVED: 3 attempts/candidates, only candidate 1 has a semantic iteration, and only 1 apply.
- Human finalization preserves every autonomous array and counter, both with one candidate and with zero candidates.

There are no synthetic candidates, attempts, semantic iterations or autonomous invocations.

## 10. AUTONOMOUS HISTORY IMMUTABILITY

Human-route tests compare the entire finalized artifact with its pre-finalization value, allowing only the separate human record and existing finalization fields to differ.

Autonomous outcome, termination reason, replication identity, run identity, invocation/attempt/candidate arrays, gate observations, Oracle history and autonomous patch provenance stay unchanged.

The existing autonomous-history comparison still rejects attempted rewrites. A persisted independent human record is itself immutable.

## 11. HUMAN PROVENANCE

Ownership is explicitly HUMAN. The record preserves actual base commit, human patch, its frozen-algorithm hash, successful verification results and actual final commit. Existing session fields preserve status and any real rollback result.

There is no candidate ordinal, sentinel or copied autonomous provenance object. Read/replay preserves the exact record and zero-candidate state without model calls, Git commands, patch application, verification or provenance regeneration.

## 12. SOURCE AUDIT

The audit compared the Phase 8D baseline hashes and isolated **only this phase's tracked-source changes**, rather than re-reviewing the inherited worktree diff.

Searched terms: `materializationBlocker`, `REFINEMENT_STAGNATION`, `Human-Augmented`, `candidateOrdinal`, `finalizationStatus`, `isHumanAugmented`, `TODO`, `FIXME`, `test.skip`, `as any`, `saveLegacyRun` and schemaVersion-4 construction/fallback.

- Removed the obsolete flapping materialization blocker only after representing its actual runtime records.
- Retained genuine guards for incomplete invocation/attempt/Oracle evidence, unsupported observations and inconsistent replication identity.
- Retained the historical candidate-owner guard only for the historical finalization representation; the new independent-provenance path does not require that owner.
- No TODO/FIXME, skipped test or `as any` workaround was added.
- `saveLegacyRun` and schemaVersion-4 constructions belong to explicit legacy paths, not fallback from failed canonical V5 persistence.
- Anti-flapping policy, terminal policy, technical budgets, Common Technical Gate, identity assignment, CREATE confinement, Build evidence, Oracle availability, RAW/NORMALIZED/APPLIED semantics, writer, readers, analytics, frontend and pairing were not changed.

The only pre-existing files changed by 8D are the V5 contract, FSM, approve route, persistence invariants, storage, two former-blocker suites and their shared harness. The new suite and this report are the only new 8D deliverables.

## 13. TEST RESULTS

Final validation:

| Command / check | Result |
|---|---|
| `npm run build` | PASS |
| `npm run build:client` | PASS |
| Exact required Jest matrix, `node --experimental-vm-modules node_modules\jest\bin\jest.js --runInBand --silent --runTestsByPath` with the 27 paths below | PASS |
| `git diff --check` | PASS |

The Jest run also used `--json --outputFile=<session>\files\phase8d-regressions.json`. Its persistent summary reports **27/27 suites, 331/331 tests, 0 failures, 0 pending/skipped, 0 todo and 0 runtime-error suites**.

Every listed suite is the corresponding `tests\<name>.test.ts` path; no required suite was replaced.

| Suite | Tests | Result |
|---|---:|---|
| Phase8DFinalContractClosure | 20 | PASS |
| PlannedExecutionV5Persistence | 7 | PASS |
| Phase8FinalClosure | 27 | PASS |
| Phase8CBuildEvidence | 15 | PASS |
| StoredRunV5Representability | 62 | PASS |
| StoredRunV5Materialization | 2 | PASS |
| TelemetryStorageV5 | 8 | PASS |
| ReplayV5 | 1 | PASS |
| ArtifactV5Invariants | 15 | PASS |
| ArtifactPersistenceInvariants | 2 | PASS |
| VerificationInvariants | 24 | PASS |
| PatchProvenanceRuntime | 19 | PASS |
| OracleAvailabilityRuntime | 14 | PASS |
| TerminalStateRuntime | 9 | PASS |
| RefinementFSMFailureBoundaries | 3 | PASS |
| RefinementFSMLimits | 5 | PASS |
| CreateScopeRuntime | 19 | PASS |
| ReplicationIdentityAssignment | 8 | PASS |
| ReplicationIdentityPropagation | 3 | PASS |
| OutcomeFinalizationSeparation | 4 | PASS |
| TelemetryStorage | 5 | PASS |
| TelemetryStorageV2 | 1 | PASS |
| TelemetryStorageOracleDuration | 10 | PASS |
| TelemetryStorageLegacyComparability | 8 | PASS |
| ArtifactSchemaEvolution | 8 | PASS |
| ArtifactV3IssueSpecProvenance | 6 | PASS |
| BuildSyntaxOracleInvariants | 26 | PASS |
| **TOTAL** | **331** | **27 suites PASS** |

Intermediate failures and disposition:

- **FIXED BY PHASE 8D:** the new negative fixture initially assigned undefined to an exact-optional property; it now actually omits the property.
- **OBSOLETE FIXTURE:** the pre-amendment compatibility fixture stripped 8C evidence from its archived session but initially finalized against the unstripped live session. It now preserves the historical autonomous session and transfers only actual observed finalization fields; production immutability was not weakened.
- **FIXED BY PHASE 8D:** an additional real-route reproduction showed HTTP 500 when a recoverable flapping rejection preceded another terminal flapping rejection. Validation now compares full failure identity rather than category alone. The new repeated-rejection regression passes.
- One preliminary matrix was intentionally interrupted for that additional correction; it is not counted as a validation result. The final complete matrix above was run after all production and test corrections.
- Final PRE-EXISTING failures, CONTRACT BLOCKERS, NEW REGRESSIONS and OUT OF SCOPE failures: **none**.

## 14. REGRESSION CHECK

All 26 previously required suites still pass their 311 tests. The new suite adds 20 tests, bringing the exact matrix to 27 suites / 331 tests.

The matrix covers prior V5 representability, canonical materialization, replay, technical attempts, patch provenance, Oracle availability, 8C Build evidence, terminal limits/boundaries, CREATE, replication identity, outcome/finalization separation and legacy V1-V4 behavior.

Backend and client build successfully. No dependency, analytics, UI or pairing change was required.

## 15. SCOPE CHECK

| Question | Answer |
|---|---|
| schemaVersion changed? | NO |
| experimentV5.ts changed? | YES |
| Amendment limited to two blockers? | YES |
| Synthetic autonomous candidate introduced? | NO |
| Synthetic technical attempt introduced? | NO |
| Counter semantics changed? | NO |
| Patch Provenance semantics changed? | NO |
| Terminal policy changed? | NO |
| Replication policy changed? | NO |
| Human finalization can exist without candidate? | YES |
| Anti-flapping rejection representable? | YES |
| Old V5 readable? | YES |
| V1-V4 changed? | NO |
| Silent V4 fallback exists? | NO |
| Analytics changed? | NO |
| Frontend changed? | NO |
| Pairing changed? | NO |

The new human record is deliberately separate; autonomous candidate-owned Patch Provenance semantics and the historical human-override compatibility branch remain intact.

## 16. CONTRACT BLOCKER CHECK

Can V5 now faithfully represent both final Phase 8 blockers? **YES**

Neither authorized runtime story requires fabricated history or a persistence downgrade.

## 17. COMPLETENESS CHECK

Every criterion from section 28 of the Phase 8D request is checked individually:

| Criterion | Status |
|---|---|
| Anti-flapping is representable | PASS |
| Candidate PASS plus pre-apply rejection is valid | PASS |
| APPLIED remains null | PASS |
| Autonomous provenance remains correct | PASS |
| Replay preserves rejection | PASS |
| Counters are unchanged | PASS |
| Zero autonomous candidates is valid for human finalization | PASS |
| No synthetic candidate | PASS |
| Human provenance has the correct owner without sentinel | PASS |
| Commit plus persistence finalization succeed | PASS |
| Autonomous outcome is unchanged | PASS |
| terminationReason is unchanged | PASS |
| Human-Augmented semantics are correct | PASS |
| Human-Augmented replay is deterministic | PASS |
| Old V5 remains readable | PASS |
| V1-V4 are unchanged | PASS |
| Materializer remains unique | PASS |
| Atomic writer is unchanged | PASS |
| No silent downgrade | PASS |
| Analytics/frontend/pairing are unchanged | PASS |
| Backend/client builds pass | PASS |
| Regression matrix passes | PASS |
| No new regression | PASS |
| git diff check passes | PASS |

## 18. FINAL STATUS

PHASE 8D STATUS: COMPLETE
