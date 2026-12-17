# PHASE 12 - EXPERIMENTAL QUALIFICATION REPORT

## 1. FROZEN BASELINE

Phases 1-11 remain COMPLETE/FROZEN. Phase 11: 94 suites / 1,114 tests, three full PASS runs, randomized seed 20261117, frozen 34 suites / 525 tests, both builds, 83/83 criteria. Phase 12 baseline captured before edits: **209 files; 209 unchanged; zero baseline removals or production edits**. Current HEAD `0c27260d06cf37e848b6641fceee862f332d8903` is not a clean release identity: the frozen worktree is dirty/inherited. Its file hash inventory and lock hash, not HEAD alone, identify the qualified instrument.

## 2. QUALIFICATION METHOD

Qualification is observational, not feature development. Q01-Q07 all use the existing real Phase 8-11 harness: real temporary Git repository, public execute/approve routes, FSM, Build/Test processes, canonical V5 writer/validator, public reader/replay routes, normalized analytics and existing frontend semantic adapters. LLM transport and main-path Semgrep results are controlled, never represented as real model inference or a real default-profile scan.

PASS means the stated invariant is supported by runtime-derived primary evidence and final assertions. FAIL means an observed invariant violation; BLOCKED means missing necessary evidence. Neither serializability, compilation nor a unit-test count alone establishes qualification. Source/fixture corrections during qualification are described in section 26.

Regenerate from the frozen worktree (PowerShell):

```powershell
$env:PHASE12_EVIDENCE_DIR = Join-Path $PWD 'qualification-output'
node --experimental-vm-modules node_modules\jest\bin\jest.js --runInBand --runTestsByPath tests\ExperimentalQualificationQ01Q10.test.ts --verbose --json --outputFile=qualification-output\jest.json
Remove-Item Env:\PHASE12_EVIDENCE_DIR
npm.cmd test -- --json --outputFile=full.json
npm.cmd test -- --randomize --seed=20261117 --showSeed --json --outputFile=randomized.json
npm.cmd run build
npm.cmd run build:client
```

The opt-in export directory is created by the test. Canonical run artifacts remain disposable fixture files and are validated before cleanup. Replay mutates no artifact; negative-control live source mutations occur only after execution. Output JSON contains a labeled sanitized projection and original raw byte digest, never a purported redacted canonical V5.

## 3. QUALIFICATION MATRIX

| Q | Research Question | Evidence | Result | Limitation |
|---|---|---|---|---|
| Q01 | Identity follows the real planned execution into every observational layer | 28 execute responses, planned/FSM identities and materialization records, unique run IDs, filenames, profile fingerprints, HTTP replay and normalized histories. | PASS | IDs are generated per execution; repeatability does not mean reusing a run ID. No collision was observed; this is not a probabilistic UUID proof. |
| Q02 | Frozen inputs remain auditable after live files change | REPAIR and CREATE snapshots, issue/category/content identity, initial Git HEAD, identity recomputation and changed-issue control. Live source and test files deliberately changed only after execution; persisted manifests/replay stay equal. | PASS | The negative control mutates disposable live fixtures, not the frozen input snapshot or repository under qualification. |
| Q03 | Treatment differences are explicit rather than hidden verification shortcuts | Same task/issue/source snapshot, first Coder request, model settings, security scope, four gate requirements/configs, fingerprint and technical budget 1. Both modes apply one candidate; MULTI_AGENT invokes Reviewer. Eligibility and Oracle states match. | PASS | BASELINE is contractually single-pass (semantic target 1); MULTI_AGENT target is 2. At common total technical budget 1 no second candidate can execute. This qualifies the common profile, not equal retry opportunity for budgets above 1. |
| Q04 | Replay is a deterministic interpretation, not a second execution | All 28 canonical files read and replayed twice through the real HTTP reader after live input mutation. Deep equality, byte equality and unchanged counters for network, agents, normalization, applicability, apply, rollback, Build, scanner, tests, record/identity access. | PASS | The HTTP reader is redirected to each disposable storage directory using the original public reader; it is not replaced by a fabricated replay response. |
| Q05 | Failure causes survive persistence, replay, analytics and presentation | Sixteen mandatory boundary paths plus scanner unavailability. Actual terminal/category/reason and Oracle observations appear in the ledger with frontend labels. Injected exceptions are explicitly controlled; artifact production, validation and reading remain real. | PASS | Normalization has frozen category UNKNOWN_FAILURE plus originalErrorName TechnicalGateNormalizationError and PATCH_VALIDATION/APPLICABILITY provenance. Verification FAIL often has no execution exception category: the Oracle FAIL and terminal reason retain its cause. |
| Q06 | Measurements distinguish observed values from absence | Coder/Reviewer token totals 36/18 (54 total), observed zero, unavailable usage, role invocation availability; real timer/CPU accumulators, controlled observed Oracle duration 0 versus absent duration, all five Oracle statuses and all three Build coverage states. Counters equal persisted record cardinalities. | PASS | Token values are controlled provider observations, not billed tokens. Inference timing measures the controlled transport; process CPU is diagnostic, not model CPU or end-to-end wall time. |
| Q07 | Human work never upgrades the autonomous outcome | Autonomous success; autonomous failure without human; successful human override after failure and without any candidate; precommit verification 422; actual postcommit OS I/O failure 500 with committed=true and HEAD checked. Immutable autonomous records and separate HUMAN provenance. | PASS | On postcommit storage failure the repository commit exists but the unchanged artifact does not claim successful human persistence. The explicit committed boundary is essential recovery evidence, not an autonomous success. |
| Q08 | Historical evidence is readable without invented modern observations | Writer-seeded V1/V2/V3/V4 controlled historical fixtures, pre8C V5 projection validated by the real reader, current non-human observationVersion=1 (8C-compatible shape), and actual candidate-free HUMAN (8D) artifact. Legacy V5 counters remain null and comparative exclusion is tested. | PASS | Historical derivatives test reader semantics; they are not historical production runs. The pre8C alternate view keeps its source identity and is excluded from the Q09 dataset to avoid double counting. |
| Q09 | Every aggregate denominator is independently reconstructible | 32 unique-ID rows: 28 runtime artifacts plus 4 declared historical controls. 64 independently reconstructed ledgers: 26 numerical metrics, autonomous rate, human rate and four Oracle pass rates, both descriptive and comparative. | PASS | This controlled test population is not a benchmark sample or pairing analysis. Counts/eligibility are exact; floating-point sums and means use absolute comparison precision 1e-8 (Jest toBeCloseTo precision 8). |
| Q10 | A scientific package states both provenance and its limits | Measured software/tool manifest, lock hash, frozen file hashes, real identity/fingerprint/snapshots, source-audited regeneration recipe, sanitized projections and original artifact byte digests. Actual offline Semgrep positive/negative controls. | PASS | No real model binary/revision, full prompts, provider token limit or executed default remote Semgrep rule-set revision is claimed. Sanitized projections are not canonical V5 and cannot independently revalidate the redacted fingerprint payload. |

## 4. Q01 - REPRODUCIBLE EXECUTION IDENTITY

**Research question:** Identity follows the real planned execution into every observational layer.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** 28 execute responses, planned/FSM identities and materialization records, unique run IDs, filenames, profile fingerprints, HTTP replay and normalized histories.

**Result:** PASS, supported by `Q01` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** IDs are generated per execution; repeatability does not mean reusing a run ID. No collision was observed; this is not a probabilistic UUID proof.

## 5. Q02 - FIXTURE / INPUT IMMUTABILITY

**Research question:** Frozen inputs remain auditable after live files change.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** REPAIR and CREATE snapshots, issue/category/content identity, initial Git HEAD, identity recomputation and changed-issue control. Live source and test files deliberately changed only after execution; persisted manifests/replay stay equal.

**Result:** PASS, supported by `Q02` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** The negative control mutates disposable live fixtures, not the frozen input snapshot or repository under qualification.

## 6. Q03 - TREATMENT ISOLATION

**Research question:** Treatment differences are explicit rather than hidden verification shortcuts.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** Same task/issue/source snapshot, first Coder request, model settings, security scope, four gate requirements/configs, fingerprint and technical budget 1. Both modes apply one candidate; MULTI_AGENT invokes Reviewer. Eligibility and Oracle states match.

**Result:** PASS, supported by `Q03` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** BASELINE is contractually single-pass (semantic target 1); MULTI_AGENT target is 2. At common total technical budget 1 no second candidate can execute. This qualifies the common profile, not equal retry opportunity for budgets above 1.

## 7. Q04 - DETERMINISTIC VERIFICATION AND REPLAY

**Research question:** Replay is a deterministic interpretation, not a second execution.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** All 28 canonical files read and replayed twice through the real HTTP reader after live input mutation. Deep equality, byte equality and unchanged counters for network, agents, normalization, applicability, apply, rollback, Build, scanner, tests, record/identity access.

**Result:** PASS, supported by `Q04` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** The HTTP reader is redirected to each disposable storage directory using the original public reader; it is not replaced by a fabricated replay response.

## 8. Q05 - FAILURE-BOUNDARY FIDELITY

**Research question:** Failure causes survive persistence, replay, analytics and presentation.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** Sixteen mandatory boundary paths plus scanner unavailability. Actual terminal/category/reason and Oracle observations appear in the ledger with frontend labels. Injected exceptions are explicitly controlled; artifact production, validation and reading remain real.

**Result:** PASS, supported by `Q05` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** Normalization has frozen category UNKNOWN_FAILURE plus originalErrorName TechnicalGateNormalizationError and PATCH_VALIDATION/APPLICABILITY provenance. Verification FAIL often has no execution exception category: the Oracle FAIL and terminal reason retain its cause.

| Scenario | Autonomous terminal state | Persisted exception category | Exact terminal reason |
|---|---|---|---|
| model-failure | INFRASTRUCTURE_ERROR | MODEL_GENERATION_FAILURE | INFRASTRUCTURE_FAILURE: MODEL_GENERATION_FAILURE: Connessione o inferenza fallita verso l'engine locale (http://127.0.0.1:11434/v1/chat/completions): Controlled model transport failure |
| extraction-failure | FAILED | DIFF_EXTRACTION_FAILURE | EXPERIMENTAL_OUTPUT_FAILURE: DIFF_EXTRACTION_FAILURE: La risposta generata non contiene un candidato Unified Diff riconoscibile |
| structural-rejection | UNRESOLVED | PATCH_NOT_APPLICABLE | REFINEMENT_BUDGET_EXHAUSTED: PATCH_NOT_APPLICABLE: La patch non supera i vincoli strutturali o di scope: La patch non supera la validazione strutturale:
[HUNK_COUNT_MISMATCH] src/target.js, hunk 1: L'hunk 1 di src/target.js dichiara oldCount=2 e newCount=2, ma contiene rispettivamente 1 righe old-side e 1 righe new-side. |
| applicability-fail | UNRESOLVED | PATCH_NOT_APPLICABLE | REFINEMENT_BUDGET_EXHAUSTED: PATCH_NOT_APPLICABLE: La patch non è applicabile né tramite Git né tramite fallback FUZZY. |
| applicability-error | INFRASTRUCTURE_ERROR | ORACLE_EXECUTION_FAILURE | INFRASTRUCTURE_FAILURE: ORACLE_EXECUTION_FAILURE: Controlled applicability process error |
| applicability-exception | INFRASTRUCTURE_ERROR | ORACLE_EXECUTION_FAILURE | INFRASTRUCTURE_FAILURE: ORACLE_EXECUTION_FAILURE: Controlled applicability exception |
| normalization-failure | INFRASTRUCTURE_ERROR | UNKNOWN_FAILURE | INFRASTRUCTURE_FAILURE: UNKNOWN_FAILURE: Controlled normalization exception |
| application-failure | INFRASTRUCTURE_ERROR | PATCH_APPLICATION_FAILURE | INFRASTRUCTURE_FAILURE: PATCH_APPLICATION_FAILURE: Controlled application failure |
| stagnation | UNRESOLVED | REFINEMENT_STAGNATION | REFINEMENT_STAGNATION: REFINEMENT_STAGNATION: La patch applicabile generata è identica a una patch candidata già valutata e non dimostra di avere incorporato il feedback cumulativo. |
| build-fail | UNRESOLVED | none (verification/budget outcome) | REFINEMENT_BUDGET_EXHAUSTED: The refinement budget was exhausted without convergence. |
| build-error | INFRASTRUCTURE_ERROR | ORACLE_EXECUTION_FAILURE | INFRASTRUCTURE_FAILURE: ORACLE_EXECUTION_FAILURE: Impossibile avviare o completare il Build/Syntax Oracle: spawn qualification-missing-compiler ENOENT |
| semgrep-fail | UNRESOLVED | none (verification/budget outcome) | REFINEMENT_BUDGET_EXHAUSTED: The refinement budget was exhausted without convergence. |
| semgrep-error | INFRASTRUCTURE_ERROR | ORACLE_EXECUTION_FAILURE | INFRASTRUCTURE_FAILURE: ORACLE_EXECUTION_FAILURE: Controlled scanner execution error |
| baseline-control | UNRESOLVED | none (verification/budget outcome) | REFINEMENT_BUDGET_EXHAUSTED: The refinement budget was exhausted without convergence. |
| budget-exhaustion | UNRESOLVED | none (verification/budget outcome) | REFINEMENT_BUDGET_EXHAUSTED: The refinement budget was exhausted without convergence. |
| rollback-failure | INFRASTRUCTURE_ERROR | ROLLBACK_FAILURE | INFRASTRUCTURE_FAILURE: ROLLBACK_FAILURE: Controlled rollback failure |

Repeated terminal states are legitimate; category, Oracle identity/status, original error name and exact reason preserve distinctions. No requirement was weakened to force all paths into an identical category.

## 9. Q06 - MEASUREMENT / TELEMETRY INTEGRITY

**Research question:** Measurements distinguish observed values from absence.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** Coder/Reviewer token totals 36/18 (54 total), observed zero, unavailable usage, role invocation availability; real timer/CPU accumulators, controlled observed Oracle duration 0 versus absent duration, all five Oracle statuses and all three Build coverage states. Counters equal persisted record cardinalities.

**Result:** PASS, supported by `Q06` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** Token values are controlled provider observations, not billed tokens. Inference timing measures the controlled transport; process CPU is diagnostic, not model CPU or end-to-end wall time.

## 10. Q07 - AUTONOMOUS VS HUMAN OUTCOME

**Research question:** Human work never upgrades the autonomous outcome.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** Autonomous success; autonomous failure without human; successful human override after failure and without any candidate; precommit verification 422; actual postcommit OS I/O failure 500 with committed=true and HEAD checked. Immutable autonomous records and separate HUMAN provenance.

**Result:** PASS, supported by `Q07` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** On postcommit storage failure the repository commit exists but the unchanged artifact does not claim successful human persistence. The explicit committed boundary is essential recovery evidence, not an autonomous success.

## 11. Q08 - LEGACY / VERSION COMPARABILITY

**Research question:** Historical evidence is readable without invented modern observations.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** Writer-seeded V1/V2/V3/V4 controlled historical fixtures, pre8C V5 projection validated by the real reader, current non-human observationVersion=1 (8C-compatible shape), and actual candidate-free HUMAN (8D) artifact. Legacy V5 counters remain null and comparative exclusion is tested.

**Result:** PASS, supported by `Q08` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** Historical derivatives test reader semantics; they are not historical production runs. The pre8C alternate view keeps its source identity and is excluded from the Q09 dataset to avoid double counting.

## 12. Q09 - ANALYTICS DENOMINATOR INTEGRITY

**Research question:** Every aggregate denominator is independently reconstructible.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** 32 unique-ID rows: 28 runtime artifacts plus 4 declared historical controls. 64 independently reconstructed ledgers: 26 numerical metrics, autonomous rate, human rate and four Oracle pass rates, both descriptive and comparative.

**Result:** PASS, supported by `Q09` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** This controlled test population is not a benchmark sample or pairing analysis. Counts/eligibility are exact; floating-point sums and means use absolute comparison precision 1e-8 (Jest toBeCloseTo precision 8).

Descriptive population, independently recomputed from per-artifact normalized observations:

| Metric | Population | Included | Excluded | Numerator | Denominator | Recomputed | Analytics |
|---|---|---|---|---|---|---|---|
| tokens | 32 | 26 | 6 | 54 | 26 | 2.076923076923077 | 2.076923076923077 |
| successfulTokens | 32 | 5 | 27 | 54 | 5 | 10.8 | 10.8 |
| verifiedTokens | 32 | 5 | 27 | 54 | 5 | 10.8 | 10.8 |
| promptTokens | 32 | 26 | 6 | 33 | 26 | 1.2692307692307692 | 1.2692307692307692 |
| completionTokens | 32 | 26 | 6 | 21 | 26 | 0.8076923076923077 | 0.8076923076923077 |
| coderTokens | 32 | 29 | 3 | 36 | 29 | 1.2413793103448276 | 1.2413793103448276 |
| reviewerTokens | 32 | 27 | 5 | 18 | 27 | 0.6666666666666666 | 0.6666666666666666 |
| inferenceDurationMs | 32 | 32 | 0 | 75.42410000005447 | 32 | 2.357003125001702 | 2.357003125001702 |
| coderInferenceDurationMs | 32 | 31 | 1 | 58.2904000000417 | 31 | 1.880335483872313 | 1.880335483872313 |
| reviewerInferenceDurationMs | 32 | 31 | 1 | 14.201100000020233 | 31 | 0.45810000000065265 | 0.45810000000065265 |
| oracleDurationMs | 32 | 25 | 7 | 58791.01 | 25 | 2351.6404 | 2351.6404 |
| totalDurationMs | 32 | 32 | 0 | 111925.54 | 32 | 3497.673125 | 3497.6731249999993 |
| orchestrationOverheadMs | 32 | 32 | 0 | 20231 | 32 | 632.21875 | 632.21875 |
| semanticIterations | 32 | 28 | 4 | 20 | 28 | 0.7142857142857143 | 0.7142857142857143 |
| technicalAttempts | 32 | 28 | 4 | 32 | 28 | 1.1428571428571428 | 1.1428571428571428 |
| coderInvocations | 32 | 28 | 4 | 32 | 28 | 1.1428571428571428 | 1.1428571428571428 |
| reviewerInvocations | 32 | 28 | 4 | 5 | 28 | 0.17857142857142858 | 0.17857142857142858 |
| candidates | 32 | 28 | 4 | 25 | 28 | 0.8928571428571429 | 0.8928571428571429 |
| appliedCandidates | 32 | 28 | 4 | 20 | 28 | 0.7142857142857143 | 0.7142857142857143 |
| residualSastCount | 32 | 17 | 15 | 1 | 17 | 0.058823529411764705 | 0.058823529411764705 |
| processAddedLines | 32 | 32 | 0 | 31 | 32 | 0.96875 | 0.96875 |
| processDeletedLines | 32 | 32 | 0 | 30 | 32 | 0.9375 | 0.9375 |
| finalAddedLines | 32 | 32 | 0 | 21 | 32 | 0.65625 | 0.65625 |
| finalDeletedLines | 32 | 32 | 0 | 20 | 32 | 0.625 | 0.625 |
| processCodeChurnLines | 32 | 32 | 0 | 61 | 32 | 1.90625 | 1.90625 |
| finalCodeChurnLines | 32 | 32 | 0 | 41 | 32 | 1.28125 | 1.28125 |
| autonomousSuccess | 32 | 32 | 0 | 10 | 32 | 31.25 | 31.25 |
| humanAugmented | 32 | 31 | 1 | 2 | 31 | 6.451612903225806 | 6.451612903225806 |
| APPLICABILITY.passRate | 30 | 29 | 1 | 26 | 29 | 89.65517241379311 | 89.65517241379311 |
| BUILD_SYNTAX.passRate | 24 | 23 | 1 | 22 | 23 | 95.65217391304348 | 95.65217391304348 |
| SEMGREP.passRate | 24 | 20 | 4 | 19 | 20 | 95 | 95 |
| FUNCTIONAL_TEST.passRate | 24 | 21 | 3 | 12 | 21 | 57.14285714285714 | 57.14285714285714 |

The machine ledger also contains every comparative row, exact exclusion-reason counts from analytics and the corresponding independent included/excluded/total/value calculation. Oracle rates are PASS/(PASS+FAIL), not PASS/all observed statuses. Human contribution is a separate rate and never enters the autonomous numerator. Different last decimal digits in durations are IEEE-754 summation-order effects within the stated precision, not missing-value substitutions.

## 13. Q10 - EXPERIMENTAL REPRODUCIBILITY PACKAGE

**Research question:** A scientific package states both provenance and its limits.

**Preconditions:** frozen Phase 11 worktree and installed locked dependencies; isolated temporary Git fixture; controlled model/scanner response sequence explicitly selected by the qualification test.

**Procedure / expected invariant:** run the existing PlannedV5Execution through real execute, persistence validation, read, two HTTP replays, analytics and frontend adapters; assert the observations described below without adapting frozen production behavior.

**Evidence collected:** Measured software/tool manifest, lock hash, frozen file hashes, real identity/fingerprint/snapshots, source-audited regeneration recipe, sanitized projections and original artifact byte digests. Actual offline Semgrep positive/negative controls.

**Result:** PASS, supported by `Q10` in the focused, full and randomized final outputs and the corresponding observed ledger rows.

**Interpretation / threat / residual limitation:** No real model binary/revision, full prompts, provider token limit or executed default remote Semgrep rule-set revision is claimed. Sanitized projections are not canonical V5 and cannot independently revalidate the redacted fingerprint payload.

## 14. GOLDEN QUALIFICATION RUN

Golden observation: `golden` in the JSON evidence ledger.

| Field | Observed value |
|---|---|
| runId | 1e9d3c43-bd75-429f-afb2-27716dfa2e64 |
| fixtureId | 97193a1395277a3259be54e33cb93b153fe65d1c9762a3f8ad8227ea728cfcc9 |
| fixtureVersion | 1 |
| experimentId | 6e666aea-e207-469d-b7de-5029d2694f11 |
| replicateId | 5bd13230-76ed-45ec-a120-6bf96714e5a9 |
| blockId | 9a125450-6f61-41f5-a42f-f3524f151bae |
| treatmentOrder | 1 |
| category / mode | REPAIR / BASELINE |
| taskId | qualification-golden |
| configFingerprint | 6d1477a9953675a1ded92fea7a40001084d6baa9542bd76cfc003d84a7592fff |
| initial HEAD | fa50432fcadc8774617bb44748df52740a5a5932 |
| autonomous outcome | CONVERGED |
| terminal reason | ALL_REQUIRED_GATES_PASSED: All required verification gates passed. |
| original relative artifact path | artifacts\qualification-golden_BASELINE_2026-11-17T16-07-21-009Z_1e9d3c43-bd75-429f-afb2-27716dfa2e64.json |
| original artifact SHA256 | a8b1820f9ad69b5761419e0f6c80ed4bfbf7ed93d1f48705bbc74fff1e7d9288 |

These IDs and hashes are actual runtime observations, not permanent test constants. All required gates PASS in this controlled golden chain; read/replay/frontend adapters and fingerprint checks succeed. The canonical transient artifact is cleaned up; this report and projection are retained. Rerunning generates new execution IDs and timing/digest values, as intended.

## 15. ENVIRONMENT MANIFEST

| Component | Observed |
|---|---|
| Node | v22.14.0 |
| npm | 10.9.2 |
| Git | git version 2.53.0.windows.2 |
| OS | win32 x64, release 10.0.26200 |
| Python | Python 3.12.10 |
| TypeScript | 5.9.3 |
| Jest | 29.7.0 |
| Vite | 5.4.21 |
| Semgrep | 1.178.0, executable available; offline probe succeeded |
| package-lock SHA256 | D7F6528F0535483931E8082B1367220AC10628993EF2ADD84FDC9E479A1F699E |

No dependency/default changed and no missing tool was installed to manufacture qualification. Local Build/Test executables are Node itself, with fixture command arguments/configuration recorded by V5. No unrelated environment dump, hostname or private home path is exported.

## 16. MODEL PROVENANCE

Persisted model configuration: loopback OpenAI-compatible base URL, configured model name `closure-model`, seed 1, temperature 0, topP 1, inference timeout 5,000 ms; same configuration for Coder and Reviewer. The harness returns controlled completion bodies and usage, so provider kind describes the interface, not an observed running model. Token limit is not present in the frozen config/payload: unavailable/not configured, not an invented number. No immutable binary/model revision is exposed or observed. This qualifies configuration/measurement provenance, not model quality, billed usage or binary reproducibility.

## 17. PROMPT PROVENANCE

Persisted prompt profile: `prompt-profile-v3`. Frozen source files plus the input manifest, category, role, prior patch/verification and Reviewer records define the implementation's prompt construction. Initial actual Coder request bodies are compared in memory for treatment parity, then discarded; they are not exported or added to producer persistence. A profile identity is not a complete prompt transcript. Artifact alone does not establish exact full request reconstruction without the matching frozen code and any provider-side transformations. No new full-prompt persistence was introduced.

## 18. TOOL PROVENANCE

| Tool | Configured provenance | Observed execution / limitation |
|---|---|---|
| Git | Real fixture repository and initial HEAD | Actual Git binary/version measured; init/commit/apply/rollback/approval boundaries exercised |
| Build | Node executable, args, timeout and env allowlist in profile | Actual Node compiler checks; PASS/FAIL/execution error; coverage COMPLETE/INCOMPLETE/UNAVAILABLE distinct from command outcome |
| Functional Test | Explicit Node command, test files, cwd, exit policy, timeout, no implicit discovery | Actual subprocess success/failure; test source snapshot retained |
| Semgrep in main harness | Frozen default semgrep profile/config persisted | Controlled result injection, not execution of default registry rules |
| Installed Semgrep probe | Explicit local rule qualification.literal; metrics off, version checks disabled, loopback deny proxies | Version 1.178.0; two local files scanned, one finding in positive.js, none in negative.js, no errors; not a security benchmark or proof of default-profile availability |

Offline probe regeneration uses a local YAML rule matching `const observed = 42;` in JavaScript (WARNING) and files with literals 42/7. Command: `semgrep scan --config rule.yml --metrics=off --disable-version-check --json --no-git-ignore positive.js negative.js`. Metrics/version-check environment flags and loopback deny proxies applied only to the probe process. Default remote rule revisions were neither fetched nor assumed immutable. Configured command names do not prove executable revision; separately measured versions supply current-host evidence.

## 19. REPEATABILITY / REPRODUCIBILITY

**Repeatability:** same frozen local environment/protocol, repeated full and seeded runs preserve identity assignment semantics, classifications, replay equality, ledger inclusion and display availability. Per-execution IDs, Git commit timestamps, durations and raw hashes may change.

**Reproducibility:** independent reconstruction requires the exact frozen worktree (209 hash identities), new qualification sources, lockfile/dependencies, compatible Windows/toolchain, and the declared controlled response sequences. HEAD alone is insufficient because the worktree is dirty. This is a regenerable protocol, not an archived machine image or guaranteed bit-identical remote model output. Deterministic replay of a completed artifact is a separate, stronger within-artifact property.

## 20. INTERNAL VALIDITY THREATS

- Controlled failures establish boundary fidelity, not natural failure prevalence; keep scenario identity and injection method explicit.
- Git and process integration can be timing-sensitive on Windows; use inherited integration budgets and a local qualification setup budget only, never production timeout changes.
- Shared global spies are restored and fixture roots cleaned in finally; each scenario has its own real Git repository.
- Qualification order is not statistical randomization of treatments. Full seeded Jest ordering checks isolation only.
- Parity is qualified at common technical budget 1. Larger MULTI_AGENT retry/refinement opportunities are an explicit contractual treatment/resource difference, not established equal opportunity with BASELINE.

## 21. CONSTRUCT VALIDITY THREATS

- Scanner mock PASS is not a vulnerability absence claim; the offline local-rule probe proves only executable functionality on those controls.
- Build command PASS is not coverage completeness: all three coverage states are observed independently.
- Controlled usage is instrument input, not a token billing audit. Unavailable observations remain null; zero is retained.
- CPU overhead is Node process CPU, not elapsed orchestration latency or model compute.
- UNKNOWN_FAILURE for normalization is coarse; original error name, phase/Oracle and reason remain available. No more specific frozen category is invented.
- Aggregate denominator validation is descriptive bookkeeping, not evidence that the toy test population estimates real-world success.

## 22. EXTERNAL VALIDITY THREATS

Toy JavaScript REPAIR/CREATE fixtures, one Windows host, Node-based Build/Test, one synthetic model interface and controlled scanner boundaries limit generalization. No real LLM effectiveness, multi-language coverage, production security effectiveness or cross-platform determinism was measured. Full frozen suites broaden contract regression coverage but do not replace external empirical research.

## 23. REPRODUCIBILITY THREATS

Model binary revision/provider behavior, remote default Semgrep rule revisions, exact provider-side prompts, OS scheduling, filesystem/Git timestamps and native tool behavior are not fully pinned by V5 alone. Record measured versions and per-file hashes, preserve the frozen worktree separately for independent reproduction, regenerate new canonical artifacts and compare semantic invariants rather than volatile IDs/timings. The public projection redacts machine-local paths: its recorded original fingerprint is validated during runtime, not recomputable from the redacted payload alone.

## 24. SECURITY / PRIVACY AUDIT

PASS for the qualification export scope: generated ledger and report contain no credential values, authorization headers, environment dumps, hostname or unnecessary absolute private home paths. Export tests reject home-path/credential-shaped values; source audit confirms only guards and controlled fixtures. The projection replaces temporary fixture roots and the Node executable path with explicit markers and is labeled non-canonical; raw artifact digests refer to pre-redaction bytes.

No private repository code was sent to an external analysis service. Model fetch is intercepted. The real Semgrep component probe uses only the explicitly created two-line toy source controls, local rule, disabled metrics/version checks and loopback deny proxies; the default network-based rules were not executed. Private local Jest/process diagnostics remain session evidence, not the distributed scientific export. This is a bounded privacy audit, not a claim that arbitrary future user/provider data cannot contain secrets.

## 25. QUALIFICATION ARTIFACTS

- [PHASE_12_EVIDENCE_LEDGER.json](PHASE_12_EVIDENCE_LEDGER.json): measured environment, frozen source hashes, audit, final validation summaries, 28 scientific projections, human boundaries and 64 denominator ledgers.
- [ExperimentalQualificationQ01Q10.test.ts](../tests/ExperimentalQualificationQ01Q10.test.ts): permanent identifiable Q01-Q10 assertions and optional export.
- [QualificationExecution.ts](../tests/helpers/QualificationExecution.ts): real harness chain, immutable read/replay checks and explicit projection boundary.
- This report: questions, method, results, threats, evidence ledger interpretation and regeneration instructions.

Raw canonical V5 files and temporary probe source/rule are not committed; they are generated and validated during execution then cleaned. Detailed raw Jest JSON/logs, failed development attempts and final verification JSON remain in the private session evidence directory.

## 26. TEST RESULTS

| Run | Suites | Passed / total | Failed | Pending | Todo | Seconds |
|---|---|---|---|---|---|---|
| phase12-full | 95 | 1124/1124 | 0 | 0 | 0 | 669.966 |
| phase12-randomized | 95 | 1124/1124 | 0 | 0 | 0 | 648.286 |
| phase12-focused-final | 1 | 10/10 | 0 | 0 | 0 | 203.174 |

Final full discovery is baseline 94/1,114 plus one qualification suite/10 tests = **95 suites / 1,124 tests**. All tests passed, zero failed/skipped/pending/todo. Full runs use the canonical npm test command with detectOpenHandles; both have empty openHandles. Focused final run is the retained golden/evidence export.

Development failures are preserved, not reclassified as product successes: attempts 1-2 were new-test type errors; attempt 3 exposed an invalid legacy derivative usage fixture; attempt 4 required recreating a disposable CREATE directory before deliberate post-run mutation; attempt 5 exposed incorrect assumptions about BASELINE cap, optional raw human flag, an extraction-stripped structural marker and floating-point reduction; attempt 6 exposed the mistaken expectation of a second semantic iteration under total budget 1. A non-final full run was intentionally interrupted to strengthen privacy detection of JSON-escaped backslashes with an explicit negative control; its exact correlated temporary fixture was cleaned. All final runs occurred after that correction in a session-owned temporary namespace. Only test/helper design was corrected. No production contract/default was changed and no failing assertion was skipped.

## 27. RANDOMIZED REGRESSION

Full canonical suite randomized with `--randomize --seed=20261117 --showSeed`: **95 suites / 1124 tests PASS**, zero failures/pending/todo/open handles. All ten Q tests pass regardless of assertion ordering; setup creates observations before any Q assertion. Seeded order tests isolation, not inferential treatment randomization.

## 28. BUILD RESULTS

Backend `npm.cmd run build`: PASS, exit 0. Client `npm.cmd run build:client`: PASS, exit 0. No manifests, lockfile, compiler options or dependencies changed.

## 29. FROZEN REGRESSION

Both final full runs include the frozen groups; no redundant subgroup rerun is substituted for full validation.

| Group | Suites | Tests | Full | Randomized |
|---|---|---|---|---|
| phase8 | 18 | 259 | PASS | PASS |
| extra | 3 | 34 | PASS | PASS |
| phase9 | 5 | 89 | PASS | PASS |
| phase10 | 2 | 105 | PASS | PASS |
| legacy | 6 | 38 | PASS | PASS |

Total frozen: **34 suites / 525 tests PASS** in each full run, including extra failure-boundary/limit invariants. Legacy schema fixtures stay versioned; no synthetic V5 counters or changed eligibility was introduced.

## 30. SOURCE AUDIT

Scope audit compares final bytes against all 209 pre-Phase-12 hashes: all unchanged. New TypeScript only: two qualification files. Source scan checks TODO/FIXME, skip/only/todo, broad unsafe casts, TS suppression, literal synthetic UUIDs, controlled outcomes/mocks and privacy guards. **Zero BUG**; no production edits.

| Classification | Evidence |
|---|---|
| VALID | Runtime identities/fingerprints/records come from real execute/FSM/storage; assertions compare observed layers; no synthetic run identity |
| TEST_ONLY_ALLOWED | Explicit controlled transport/scanner results and injected boundary exceptions; token fixtures; deliberate post-run live mutation; privacy regex and local setup budget |
| DOCUMENTATION_ALLOWED | Observed UUIDs, versions, hashes, measured counts and final PASS conclusions in this report/JSON; limitations explicit |
| BUG | 0 |

All match lines/classifications for new test sources are in the JSON ledger. Hard-coded input/expected statuses are test fixtures and invariants, not fabricated qualification results. No TODO, skipped core case, suppression, runtime success fallback or Phase 13 pairing code was added. `git diff --check` passes; new files also checked for trailing whitespace/conflict markers.

## 31. FILE MODIFICATI

Exactly four Phase 12 additions:

1. [tests/ExperimentalQualificationQ01Q10.test.ts](../tests/ExperimentalQualificationQ01Q10.test.ts)
2. [tests/helpers/QualificationExecution.ts](../tests/helpers/QualificationExecution.ts)
3. [docs/PHASE_12_EVIDENCE_LEDGER.json](PHASE_12_EVIDENCE_LEDGER.json)
4. [docs/PHASE_12_FINAL_REPORT.md](PHASE_12_FINAL_REPORT.md)

No inherited file changed or was removed. Dirty Phase 1-11 work was preserved. No commit was created.

## 32. SCOPE CHECK

| Scope question | Answer |
|---|---|
| experimentV5.ts changed? | NO |
| RefinementFSM changed? | NO |
| GitManager changed? | NO |
| TelemetryStorage production changed? | NO |
| AnalyticsSemantics changed? | NO |
| Frontend production changed? | NO |
| Artifact schema changed? | NO |
| Runtime defaults changed? | NO |
| Prompt semantics changed? | NO |
| Oracle semantics changed? | NO |
| Counter semantics changed? | NO |
| Pairing implemented? | NO |
| Secrets persisted? | NO |
| Bit-identical LLM reproducibility claimed? | NO |

Answers compare against the Phase 12 baseline, not Git HEAD; the inherited Phase 11 GitManager fix remains untouched.

## 33. DEFERRED ITEMS

- PHASE 13;
- PHASE 14.

## 34. COMPLETENESS CHECK

All original criteria, verbatim and in order:

| # | Criterion | PASS/FAIL/BLOCKED | Evidence |
|---|---|---|---|
| 1 | Q01 definita; | PASS | Q01; sections 4 and 3; final focused/full/seeded assertions |
| 2 | Q01 evidence collected; | PASS | Q01; sections 4 and 3; final focused/full/seeded assertions |
| 3 | Q01 PASS; | PASS | Q01; sections 4 and 3; final focused/full/seeded assertions |
| 4 | Q02 definita; | PASS | Q02; sections 5 and 3; final focused/full/seeded assertions |
| 5 | Q02 evidence collected; | PASS | Q02; sections 5 and 3; final focused/full/seeded assertions |
| 6 | Q02 PASS; | PASS | Q02; sections 5 and 3; final focused/full/seeded assertions |
| 7 | Q03 definita; | PASS | Q03; sections 6 and 3; final focused/full/seeded assertions |
| 8 | Q03 evidence collected; | PASS | Q03; sections 6 and 3; final focused/full/seeded assertions |
| 9 | Q03 PASS; | PASS | Q03; sections 6 and 3; final focused/full/seeded assertions |
| 10 | Q04 definita; | PASS | Q04; sections 7 and 3; final focused/full/seeded assertions |
| 11 | Q04 evidence collected; | PASS | Q04; sections 7 and 3; final focused/full/seeded assertions |
| 12 | Q04 PASS; | PASS | Q04; sections 7 and 3; final focused/full/seeded assertions |
| 13 | Q05 definita; | PASS | Q05; sections 8 and 3; final focused/full/seeded assertions |
| 14 | Q05 evidence collected; | PASS | Q05; sections 8 and 3; final focused/full/seeded assertions |
| 15 | Q05 PASS; | PASS | Q05; sections 8 and 3; final focused/full/seeded assertions |
| 16 | Q06 definita; | PASS | Q06; sections 9 and 3; final focused/full/seeded assertions |
| 17 | Q06 evidence collected; | PASS | Q06; sections 9 and 3; final focused/full/seeded assertions |
| 18 | Q06 PASS; | PASS | Q06; sections 9 and 3; final focused/full/seeded assertions |
| 19 | Q07 definita; | PASS | Q07; sections 10 and 3; final focused/full/seeded assertions |
| 20 | Q07 evidence collected; | PASS | Q07; sections 10 and 3; final focused/full/seeded assertions |
| 21 | Q07 PASS; | PASS | Q07; sections 10 and 3; final focused/full/seeded assertions |
| 22 | Q08 definita; | PASS | Q08; sections 11 and 3; final focused/full/seeded assertions |
| 23 | Q08 evidence collected; | PASS | Q08; sections 11 and 3; final focused/full/seeded assertions |
| 24 | Q08 PASS; | PASS | Q08; sections 11 and 3; final focused/full/seeded assertions |
| 25 | Q09 definita; | PASS | Q09; sections 12 and 3; final focused/full/seeded assertions |
| 26 | Q09 evidence collected; | PASS | Q09; sections 12 and 3; final focused/full/seeded assertions |
| 27 | Q09 PASS; | PASS | Q09; sections 12 and 3; final focused/full/seeded assertions |
| 28 | Q10 definita; | PASS | Q10; sections 13 and 3; final focused/full/seeded assertions |
| 29 | Q10 evidence collected; | PASS | Q10; sections 13 and 3; final focused/full/seeded assertions |
| 30 | Q10 PASS; | PASS | Q10; sections 13 and 3; final focused/full/seeded assertions |
| 31 | almeno un golden execution path reale; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 32 | golden artifact V5 valido; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 33 | golden read PASS; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 34 | golden replay PASS; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 35 | golden analytics PASS; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 36 | identity provenance completa; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 37 | fixture provenance completa; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 38 | config fingerprint verificabile; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 39 | model config provenance verificabile; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 40 | prompt profile provenance verificabile; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 41 | Oracle config provenance verificabile; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 42 | Build config provenance verificabile; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 43 | Semgrep profile provenance verificabile; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 44 | runtime identity disponibile; | PASS | Golden observation and profile/snapshot/fingerprint; sections 13-18; JSON ledger |
| 45 | outcome autonomo preservato; | PASS | Q05-Q09; failure, human, metric and denominator ledger observations |
| 46 | human provenance separata; | PASS | Q05-Q09; failure, human, metric and denominator ledger observations |
| 47 | zero/unavailable preservati end-to-end; | PASS | Q05-Q09; failure, human, metric and denominator ledger observations |
| 48 | failure boundaries non collassati; | PASS | Q05-Q09; failure, human, metric and denominator ledger observations |
| 49 | comparative legacy semantics preservate; | PASS | Q05-Q09; failure, human, metric and denominator ledger observations |
| 50 | denominator ledger ricostruibile; | PASS | Q05-Q09; failure, human, metric and denominator ledger observations |
| 51 | replay senza re-execution; | PASS | Q02-Q04 plus byte/identity/call-count checks and 209-file unchanged baseline |
| 52 | artifact immutability dimostrata; | PASS | Q02-Q04 plus byte/identity/call-count checks and 209-file unchanged baseline |
| 53 | qualification non muta input; | PASS | Q02-Q04 plus byte/identity/call-count checks and 209-file unchanged baseline |
| 54 | qualification non muta defaults; | PASS | Q02-Q04 plus byte/identity/call-count checks and 209-file unchanged baseline |
| 55 | qualification non modifica schema; | PASS | Q02-Q04 plus byte/identity/call-count checks and 209-file unchanged baseline |
| 56 | qualification non implementa pairing; | PASS | Q02-Q04 plus byte/identity/call-count checks and 209-file unchanged baseline |
| 57 | environment manifest prodotto; | PASS | Measured environment/software hashes and explicit model/prompt/tool limitations, sections 15-18 |
| 58 | package-lock identity/hash registrata; | PASS | Measured environment/software hashes and explicit model/prompt/tool limitations, sections 15-18 |
| 59 | external tool availability registrata; | PASS | Measured environment/software hashes and explicit model/prompt/tool limitations, sections 15-18 |
| 60 | model revision limitation documentata; | PASS | Measured environment/software hashes and explicit model/prompt/tool limitations, sections 15-18 |
| 61 | prompt reconstruction limitation documentata, se presente; | PASS | Measured environment/software hashes and explicit model/prompt/tool limitations, sections 15-18 |
| 62 | external tool version limitation documentata, se presente; | PASS | Measured environment/software hashes and explicit model/prompt/tool limitations, sections 15-18 |
| 63 | security/privacy audit PASS; | PASS | Export privacy guards, source audit and offline probe policy, section 24 |
| 64 | nessun secret nei qualification artifacts; | PASS | Export privacy guards, source audit and offline probe policy, section 24 |
| 65 | internal-validity threats documentate; | PASS | Repeatability/reproducibility distinction and four threat classes, sections 19-23 |
| 66 | construct-validity threats documentate; | PASS | Repeatability/reproducibility distinction and four threat classes, sections 19-23 |
| 67 | external-validity threats documentate; | PASS | Repeatability/reproducibility distinction and four threat classes, sections 19-23 |
| 68 | reproducibility threats documentate; | PASS | Repeatability/reproducibility distinction and four threat classes, sections 19-23 |
| 69 | repeatability distinta da reproducibility; | PASS | Repeatability/reproducibility distinction and four threat classes, sections 19-23 |
| 70 | nessuna claim bit-identical non supportata; | PASS | Repeatability/reproducibility distinction and four threat classes, sections 19-23 |
| 71 | full suite PASS; | PASS | Final canonical 95 suites / 1,124 PASS; zero failed/skipped/pending/todo |
| 72 | zero failed tests; | PASS | Final canonical 95 suites / 1,124 PASS; zero failed/skipped/pending/todo |
| 73 | zero skipped core; | PASS | Final canonical 95 suites / 1,124 PASS; zero failed/skipped/pending/todo |
| 74 | zero pending; | PASS | Final canonical 95 suites / 1,124 PASS; zero failed/skipped/pending/todo |
| 75 | zero todo; | PASS | Final canonical 95 suites / 1,124 PASS; zero failed/skipped/pending/todo |
| 76 | randomized regression PASS; | PASS | Full randomized seed 20261117: 95 suites / 1,124 PASS |
| 77 | backend build PASS; | PASS | Actual backend/client build exit codes 0, section 28 |
| 78 | client build PASS; | PASS | Actual backend/client build exit codes 0, section 28 |
| 79 | frozen Phase 8 regression PASS; | PASS | Frozen 34 suites / 525 tests included and PASS in both full runs, section 29 |
| 80 | frozen Phase 9 regression PASS; | PASS | Frozen 34 suites / 525 tests included and PASS in both full runs, section 29 |
| 81 | frozen Phase 10 regression PASS; | PASS | Frozen 34 suites / 525 tests included and PASS in both full runs, section 29 |
| 82 | legacy regression PASS; | PASS | Frozen 34 suites / 525 tests included and PASS in both full runs, section 29 |
| 83 | source audit zero BUG; | PASS | Source/scope audit, all 209 baseline files unchanged, diff and new-file whitespace checks |
| 84 | git diff limitato allo scope; | PASS | Source/scope audit, all 209 baseline files unchanged, diff and new-file whitespace checks |
| 85 | git diff check PASS; | PASS | Source/scope audit, all 209 baseline files unchanged, diff and new-file whitespace checks |
| 86 | Phase 13 non iniziata; | PASS | Scope contains only qualification tests/helper/report/ledger; full/seeded builds and regressions PASS |
| 87 | Phase 14 non iniziata; | PASS | Scope contains only qualification tests/helper/report/ledger; full/seeded builds and regressions PASS |
| 88 | nessuna nuova regression. | PASS | Scope contains only qualification tests/helper/report/ledger; full/seeded builds and regressions PASS |

## 35. FINAL STATUS

Q01-Q10: 10 PASS / 0 FAIL / 0 BLOCKED. Original completeness criteria: 88 PASS / 0 FAIL / 0 BLOCKED. Qualification is bounded by the stated controlled-harness and provenance limitations; it does not claim live model effectiveness, a default-profile production Semgrep scan or bit-identical LLM reproduction.

PHASE 12 STATUS: COMPLETE
