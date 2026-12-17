import {
    describe,
    expect,
    it
} from '@jest/globals';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import {
    assertStoredRunV5Invariants,
    isStoredRunV5,
    parseStoredRunV5
} from '../src/telemetry/ArtifactPersistenceInvariants.js';
import {
    canonicalJsonV1,
    CONFIG_FINGERPRINT_V1,
    normalizeFingerprintPathV1,
    PATCH_HASH_V1
} from '../src/types/experimentV5.js';
import type {
    ConfigFingerprintPayloadV1,
    OracleObservationV5,
    StoredRunV5
} from '../src/types/experimentV5.js';
import type { BuildOracleConfig } from '../src/inference/BuildOracleConfig.js';
import type { ExperimentSemgrepConfig } from '../src/types/analytics.js';
import type {
    AgentUsage,
    ComputationalTelemetry,
    TestExecutionReport,
    WorkbenchSessionState
} from '../src/types/domain.js';

const HASH_A = 'a'.repeat(64);
const PATCH =
    'diff --git a/src/example.ts b/src/example.ts\n' +
    'index 1111111..2222222 100644\n' +
    '--- a/src/example.ts\n' +
    '+++ b/src/example.ts\n' +
    '@@ -1,1 +1,1 @@\n' +
    '-old\n' +
    '+new\n';

const usage: AgentUsage = {
    promptTokens: 10,
    completionTokens: 5,
    tokenUsageAvailable: true,
    inferenceDurationMs: 20
};

const unavailableUsage: AgentUsage = {
    promptTokens: null,
    completionTokens: null,
    tokenUsageAvailable: false,
    inferenceDurationMs: 0
};

const buildOracleConfig: BuildOracleConfig = {
    command: 'npm',
    args: ['run', 'build'],
    timeoutMs: 30_000,
    envAllowList: []
};

const semgrepConfig: ExperimentSemgrepConfig = {
    command: 'semgrep',
    timeoutMs: 30_000,
    envAllowList: []
};

const telemetry: ComputationalTelemetry = {
    promptTokens: 10,
    completionTokens: 5,
    tokenUsageAvailable: true,
    inferenceDurationMs: 20,
    oracleDurationMs: 10,
    oracleDurationAvailable: true,
    orchestrationOverheadMs: 0,
    totalDurationMs: 30,
    agentUsage: {
        CODER: usage,
        REVIEWER: unavailableUsage
    }
};

const testReport: TestExecutionReport = {
    oracleStatus: 'PASS',
    command: 'npm',
    args: ['test'],
    cwd: '.',
    timeoutMs: 30_000,
    envAllowList: [],
    oracleFilesExecuted: ['tests/example.test.ts'],
    implicitDiscoveryUsed: false,
    expectedExitPolicy: {
        passExitCodes: [0],
        failExitCodes: [1],
        executionErrorExitCodes: []
    },
    exitCode: 0,
    suitePassed: true,
    timedOut: false,
    oracleFailed: false,
    totalTests: 1,
    passedTests: 1,
    failedTests: 0,
    skippedTests: 0,
    xfailedTests: 0,
    xpassedTests: 0,
    errorTests: 0,
    passRate: 1,
    durationMs: 10,
    failureDetails: [],
    stdout: '1 passed',
    stderr: '',
    rawStdout: '1 passed',
    rawStderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    executionDurationMs: 10
};

const configPayload: ConfigFingerprintPayloadV1 = {
    fixtureId: 'fixture-1',
    fixtureVersion: '1.0.0',
    fixtureContentHash: HASH_A,
    oracleProfileId: 'oracle-v1',
    promptProfileId: 'prompt-v1',
    semgrepProfileId: 'semgrep-v1',
    semgrepProfileConfigs: ['auto'],
    oracleRequirements: {
        APPLICABILITY: 'REQUIRED',
        BUILD_SYNTAX: 'REQUIRED',
        SEMGREP: 'REQUIRED',
        FUNCTIONAL_TEST: 'REQUIRED'
    },
    buildOracleConfig: {
        command: 'npm',
        args: ['run', 'build'],
        timeoutMs: 30_000,
        envAllowList: []
    },
    functionalTestOracleConfig: {
        command: 'npm',
        args: ['test'],
        cwd: '.',
        timeoutMs: 30_000,
        oracleFiles: ['tests/example.test.ts'],
        envAllowList: [],
        expectedExitPolicy: {
            passExitCodes: [0],
            failExitCodes: [1],
            executionErrorExitCodes: []
        },
        allowImplicitDiscovery: false
    },
    semgrepConfig: {
        command: 'semgrep',
        timeoutMs: 30_000,
        envAllowList: []
    },
    modelConfig: {
        baseUrl: 'http://localhost:11434/v1',
        modelName: 'model-v1',
        seed: 1,
        temperature: 0,
        topP: 1,
        inferenceTimeoutMs: 60_000
    },
    runtimeIdentity: {
        runtime: 'local-runtime-v1',
        identityObserved: true
    },
    maxTechnicalAttempts: 2
};

const observations: readonly OracleObservationV5[] = [
    {
        oracle: 'APPLICABILITY',
        required: true,
        status: 'PASS',
        executionObserved: true,
        metricsObserved: true,
        durationMs: 0,
        evidence: {
            applyMode: 'GIT',
            patchHash: PATCH_HASH_V1(PATCH)
        },
        blockedBy: null,
        blockedReason: null
    },
    {
        oracle: 'BUILD_SYNTAX',
        required: true,
        status: 'PASS',
        executionObserved: true,
        metricsObserved: true,
        durationMs: 10,
        evidence: {
            command: 'npm',
            args: ['run', 'build'],
            cwd: '.',
            timeoutMs: 30_000,
            envAllowList: [],
            exitCode: 0,
            timedOut: false,
            stdout: '',
            stderr: '',
            stdoutTruncated: false,
            stderrTruncated: false
        },
        buildCoverage: {
            status: 'OBSERVED',
            proof: 'FILE_MANIFEST',
            coveredFiles: ['src/example.ts'],
            requiredFiles: ['src/example.ts'],
            manifestHash: HASH_A
        },
        blockedBy: null,
        blockedReason: null
    },
    {
        oracle: 'SEMGREP',
        required: true,
        status: 'PASS',
        executionObserved: true,
        metricsObserved: true,
        durationMs: 10,
        evidence: {
            findings: [],
            scannedFiles: ['src/example.ts']
        },
        blockedBy: null,
        blockedReason: null
    },
    {
        oracle: 'FUNCTIONAL_TEST',
        required: true,
        status: 'PASS',
        executionObserved: true,
        metricsObserved: true,
        durationMs: 10,
        evidence: {
            report: testReport
        },
        blockedBy: null,
        blockedReason: null
    }
];

const createValidRun = (): StoredRunV5 => {
    const configFingerprint = CONFIG_FINGERPRINT_V1(configPayload);
    const appliedPatchHash = PATCH_HASH_V1(PATCH);
    const session: WorkbenchSessionState = {
        taskId: 'task-1',
        runId: 'run-1',
        issueSpec: 'Update the example value.',
        category: 'REPAIR',
        status: 'CONVERGED',
        autonomousStatus: 'CONVERGED',
        finalizationStatus: 'NOT_FINALIZED',
        candidateVerified: true,
        autonomousRunSucceeded: true,
        targetFiles: ['src/example.ts'],
        testFiles: ['tests/example.test.ts'],
        currentIteration: 1,
        maxIterations: 1,
        iterations: [],
        finalPatch: PATCH,
        cumulativeTelemetry: telemetry,
        isHumanAugmented: false,
        initialHead: '1111111111111111111111111111111111111111'
    };

    return {
        schemaVersion: 5,
        metadata: {
            runId: 'run-1',
            taskId: 'task-1',
            category: 'REPAIR',
            mode: 'MULTI_AGENT',
            timestamp: '2026-10-30T11:00:00.000Z',
            status: 'CONVERGED',
            inferenceTimeoutMs: 60_000
        },
        experimentProfile: {
            oracleProfileId: 'oracle-v1',
            promptProfileId: 'prompt-v1',
            semgrepProfile: {
                id: 'semgrep-v1',
                configs: ['auto']
            },
            oracleRequirements: configPayload.oracleRequirements,
            buildOracleConfig,
            functionalTestOracleConfig: {
                command: 'npm',
                args: ['test'],
                cwd: '.',
                timeoutMs: 30_000,
                oracleFiles: ['tests/example.test.ts'],
                envAllowList: [],
                expectedExitPolicy: {
                    passExitCodes: [0],
                    failExitCodes: [1],
                    executionErrorExitCodes: []
                },
                allowImplicitDiscovery: false
            },
            semgrepConfig,
            modelConfig: configPayload.modelConfig,
            runtimeIdentity: configPayload.runtimeIdentity,
            fixture: {
                fixtureId: 'fixture-1',
                fixtureVersion: '1.0.0',
                taskId: 'task-1',
                category: 'REPAIR',
                targetFiles: ['src/example.ts'],
                testFiles: ['tests/example.test.ts'],
                issueSpec: 'Update the example value.',
                contentHash: HASH_A
            },
            limits: {
                maxTechnicalAttempts: 2,
                semanticIterationTarget: 1
            },
            configFingerprintPayload: configPayload,
            configFingerprint
        },
        fixtureSnapshot: {
            fixtureId: 'fixture-1',
            fixtureVersion: '1.0.0',
            manifest: {
                targetFiles: ['src/example.ts'],
                testFiles: ['tests/example.test.ts']
            },
            contentHash: HASH_A
        },
        replication: {
            experimentId: 'experiment-1',
            replicateId: 'replicate-1',
            blockId: 'block-1',
            treatmentOrder: 1
        },
        coderInvocations: [{
            invocationId: 'coder-1',
            semanticIterationTarget: 1,
            attempt: 1,
            invocationObserved: true,
            outcome: 'CANDIDATE_EXTRACTED',
            usage
        }],
        technicalAttempts: [{
            technicalAttempt: 1,
            semanticIterationTarget: 1,
            coderInvocationId: 'coder-1',
            outcome: 'CANDIDATE_APPLIED',
            candidateOrdinal: 1
        }],
        candidates: [{
            candidateOrdinal: 1,
            semanticIterationTarget: 1,
            coderInvocationId: 'coder-1',
            applicability: {
                status: 'PASS',
                reason: null
            },
            patch: {
                rawPatch: PATCH,
                rawPatchHash: appliedPatchHash,
                normalizedPatch: null,
                normalizedPatchHash: null,
                normalization: 'NONE',
                structuralViolations: [],
                appliedPatch: PATCH,
                appliedPatchHash,
                applyMode: 'GIT',
                finalAutonomousVerifiedPatchHash: appliedPatchHash,
                humanOverride: null
            }
        }],
        semanticIterations: [{
            semanticIteration: 1,
            semanticIterationTarget: 1,
            candidateOrdinal: 1,
            oracleObservations: observations,
            decision: {
                valid: true,
                converged: true,
                shouldRefine: false,
                hasExecutionError: false,
                hasRequiredUnavailable: false,
                hasInvariantViolation: false,
                hasBlockedResults: false,
                missingRequiredOracles: [],
                duplicateOracles: [],
                requirementMismatches: [],
                requiredFailureOracles: [],
                requiredExecutionErrorOracles: [],
                requiredUnavailableOracles: [],
                blockedOracles: []
            },
            verifiedIteration: 1
        }],
        reviewerInvocations: [],
        session
    };
};

describe('StoredRunV5 invariants', () => {
    it('Phase8C reads pre-amendment complete-coverage V5 without adding observations or rewriting bytes', async () => {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-pre-amendment-'));
        try {
            const original = createValidRun();
            const runId = randomUUID();
            const run: StoredRunV5 = {
                ...original,
                metadata: { ...original.metadata, runId },
                session: { ...original.session, runId }
            };
            const bytes = JSON.stringify(run, null, 2);
            const artifact = path.join(directory, `${runId}.json`);
            await fs.writeFile(artifact, bytes);
            const storage = new TelemetryStorage(directory);
            expect(await storage.getRun(runId)).toEqual(run);
            expect(await storage.getRun(runId)).toEqual(run);
            expect(run.observationVersion).toBeUndefined();
            expect(run.technicalGateObservations).toBeUndefined();
            expect(run.semanticIterations[0]?.oracleObservations[1]?.buildEvidence).toBeUndefined();
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);
            expect(await fs.readdir(directory)).toEqual([`${runId}.json`]);
        } finally {
            await fs.rm(directory, { recursive: true, force: true });
        }
    });

    it('parses a complete V5 artifact with independent counter and provenance records', () => {
        const run = createValidRun();

        expect(isStoredRunV5(run)).toBe(true);
        expect(parseStoredRunV5(run)).toBe(run);
        expect(() => assertStoredRunV5Invariants(run)).not.toThrow();
    });

    it('rejects a raw patch hash that does not match PATCH_HASH_V1', () => {
        const run = createValidRun();
        const invalid: StoredRunV5 = {
            ...run,
            candidates: run.candidates.map((candidate) => ({
                ...candidate,
                patch: {
                    ...candidate.patch,
                    rawPatchHash: HASH_A
                }
            }))
        };

        expect(() => assertStoredRunV5Invariants(invalid)).toThrow(
            expect.objectContaining({ invariant: 'RAW_PATCH_HASH' })
        );
        expect(isStoredRunV5(invalid)).toBe(false);
    });

    it('does not accept Build PASS when coverage is unavailable', () => {
        const run = createValidRun();
        const invalid: StoredRunV5 = {
            ...run,
            semanticIterations: run.semanticIterations.map((iteration) => ({
                ...iteration,
                oracleObservations: iteration.oracleObservations.map((observation) =>
                    observation.oracle === 'BUILD_SYNTAX'
                        ? {
                            ...observation,
                            buildCoverage: {
                                status: 'NOT_AVAILABLE',
                                proof: null,
                                coveredFiles: [],
                                requiredFiles: [],
                                manifestHash: null
                            }
                        }
                        : observation
                )
            }))
        };

        expect(() => assertStoredRunV5Invariants(invalid)).toThrow(
            expect.objectContaining({ invariant: 'BUILD_COVERAGE' })
        );
    });

    it.each(['coveredFiles', 'requiredFiles'] as const)(
        'rejects Build PASS when %s omits a changed file',
        (field) => {
            const run = createValidRun();
            const invalid: StoredRunV5 = {
                ...run,
                semanticIterations: run.semanticIterations.map((iteration) => ({
                    ...iteration,
                    oracleObservations: iteration.oracleObservations.map((observation) =>
                        observation.oracle === 'BUILD_SYNTAX'
                            ? {
                                ...observation,
                                buildCoverage: {
                                    ...observations[1]!.buildCoverage!,
                                    [field]: ['src/other.ts']
                                }
                            }
                            : observation
                    )
                }))
            };

            expect(() => assertStoredRunV5Invariants(invalid)).toThrow(
                expect.objectContaining({ invariant: 'BUILD_COVERAGE' })
            );
        }
    );

    it('preserves observed Build execution when coverage metrics are unavailable', () => {
        const run = createValidRun();
        const unavailable: StoredRunV5 = {
            ...run,
            metadata: {
                ...run.metadata,
                status: 'UNRESOLVED'
            },
            candidates: run.candidates.map((candidate) => ({
                ...candidate,
                patch: {
                    ...candidate.patch,
                    finalAutonomousVerifiedPatchHash: null
                }
            })),
            semanticIterations: run.semanticIterations.map((iteration) => ({
                ...iteration,
                oracleObservations: iteration.oracleObservations.map((observation) =>
                    observation.oracle === 'BUILD_SYNTAX'
                        ? {
                            ...observation,
                            status: 'NOT_AVAILABLE' as const,
                            metricsObserved: false,
                            buildCoverage: {
                                status: 'NOT_AVAILABLE' as const,
                                proof: null,
                                coveredFiles: [],
                                requiredFiles: [],
                                manifestHash: null
                            }
                        }
                        : observation
                ),
                decision: {
                    valid: true,
                    converged: false,
                    shouldRefine: false,
                    hasExecutionError: false,
                    hasRequiredUnavailable: true,
                    hasInvariantViolation: false,
                    hasBlockedResults: false,
                    missingRequiredOracles: [],
                    duplicateOracles: [],
                    requirementMismatches: [],
                    requiredFailureOracles: [],
                    requiredExecutionErrorOracles: [],
                    requiredUnavailableOracles: ['BUILD_SYNTAX'],
                    blockedOracles: []
                }
            })),
            session: {
                ...run.session,
                status: 'UNRESOLVED',
                autonomousStatus: 'UNRESOLVED',
                candidateVerified: false,
                autonomousRunSucceeded: false
            }
        };

        const buildObservation =
            unavailable.semanticIterations[0]?.oracleObservations.find(
                (observation) => observation.oracle === 'BUILD_SYNTAX'
            );
        expect(buildObservation?.executionObserved).toBe(true);
        expect(buildObservation?.metricsObserved).toBe(false);
        expect(() => assertStoredRunV5Invariants(unavailable)).not.toThrow();
    });

    it('blocks downstream functional tests after a required Semgrep execution error', () => {
        const run = createValidRun();
        const invalid: StoredRunV5 = {
            ...run,
            metadata: {
                ...run.metadata,
                status: 'INFRASTRUCTURE_ERROR'
            },
            technicalAttempts: [{
                ...run.technicalAttempts[0]!,
                outcome: 'ORACLE_EXECUTION_ERROR',
                error: {
                    phase: 'EVALUATION',
                    category: 'ORACLE_EXECUTION_FAILURE',
                    message: 'Semgrep could not start.',
                    recoverable: false
                }
            }],
            candidates: run.candidates.map((candidate) => ({
                ...candidate,
                patch: {
                    ...candidate.patch,
                    finalAutonomousVerifiedPatchHash: null
                }
            })),
            semanticIterations: run.semanticIterations.map((iteration) => ({
                ...iteration,
                oracleObservations: iteration.oracleObservations.map((observation) => {
                    if (observation.oracle === 'SEMGREP') {
                        return {
                            ...observation,
                            status: 'EXECUTION_ERROR' as const,
                            metricsObserved: false,
                            evidence: {
                                findings: [],
                                scannedFiles: [],
                                executionError: 'Semgrep could not start.'
                            }
                        };
                    }
                    if (observation.oracle === 'FUNCTIONAL_TEST') {
                        return {
                            ...observation,
                            status: 'BLOCKED' as const,
                            executionObserved: false,
                            metricsObserved: false,
                            durationMs: 0,
                            evidence: null,
                            blockedBy: 'SEMGREP' as const,
                            blockedReason: 'Blocked after required Semgrep execution error.'
                        };
                    }
                    return observation;
                }),
                decision: {
                    valid: true,
                    converged: false,
                    shouldRefine: false,
                    hasExecutionError: true,
                    hasRequiredUnavailable: false,
                    hasInvariantViolation: false,
                    hasBlockedResults: true,
                    missingRequiredOracles: [],
                    duplicateOracles: [],
                    requirementMismatches: [],
                    requiredFailureOracles: [],
                    requiredExecutionErrorOracles: ['SEMGREP'],
                    requiredUnavailableOracles: [],
                    blockedOracles: ['FUNCTIONAL_TEST']
                },
                verifiedIteration: 1
            })),
            session: {
                ...run.session,
                status: 'INFRASTRUCTURE_ERROR',
                autonomousStatus: 'INFRASTRUCTURE_ERROR',
                candidateVerified: false,
                autonomousRunSucceeded: false
            }
        };

        expect(() => assertStoredRunV5Invariants(invalid)).not.toThrow();
    });

    it('allows Functional Test after a Semgrep FAIL and records a refinement decision', () => {
        const run = createValidRun();
        const unresolved: StoredRunV5 = {
            ...run,
            metadata: {
                ...run.metadata,
                status: 'UNRESOLVED'
            },
            candidates: run.candidates.map((candidate) => ({
                ...candidate,
                patch: {
                    ...candidate.patch,
                    finalAutonomousVerifiedPatchHash: null
                }
            })),
            semanticIterations: run.semanticIterations.map((iteration) => ({
                ...iteration,
                oracleObservations: iteration.oracleObservations.map((observation) =>
                    observation.oracle === 'SEMGREP'
                        ? { ...observation, status: 'FAIL' as const }
                        : observation
                ),
                decision: {
                    valid: true,
                    converged: false,
                    shouldRefine: true,
                    hasExecutionError: false,
                    hasRequiredUnavailable: false,
                    hasInvariantViolation: false,
                    hasBlockedResults: false,
                    missingRequiredOracles: [],
                    duplicateOracles: [],
                    requirementMismatches: [],
                    requiredFailureOracles: ['SEMGREP'],
                    requiredExecutionErrorOracles: [],
                    requiredUnavailableOracles: [],
                    blockedOracles: []
                }
            })),
            session: {
                ...run.session,
                status: 'UNRESOLVED',
                autonomousStatus: 'UNRESOLVED',
                candidateVerified: false,
                autonomousRunSucceeded: false
            }
        };

        expect(() => assertStoredRunV5Invariants(unresolved)).not.toThrow();
    });

    it('allows Build FAIL to block downstream Oracle observations with the correct cause', () => {
        const run = createValidRun();
        const unresolved: StoredRunV5 = {
            ...run,
            metadata: {
                ...run.metadata,
                status: 'UNRESOLVED'
            },
            candidates: run.candidates.map((candidate) => ({
                ...candidate,
                patch: {
                    ...candidate.patch,
                    finalAutonomousVerifiedPatchHash: null
                }
            })),
            semanticIterations: run.semanticIterations.map((iteration) => ({
                ...iteration,
                oracleObservations: iteration.oracleObservations.map((observation) => {
                    if (observation.oracle === 'BUILD_SYNTAX') {
                        return {
                            ...observation,
                            status: 'FAIL' as const,
                            evidence: {
                                ...observation.evidence!,
                                exitCode: 1
                            }
                        };
                    }
                    if (observation.oracle === 'SEMGREP' ||
                        observation.oracle === 'FUNCTIONAL_TEST') {
                        return {
                            ...observation,
                            status: 'BLOCKED' as const,
                            executionObserved: false,
                            metricsObserved: false,
                            durationMs: 0,
                            evidence: null,
                            blockedBy: 'BUILD_SYNTAX' as const,
                            blockedReason: 'Blocked after required Build failure.'
                        };
                    }
                    return observation;
                }),
                decision: {
                    valid: true,
                    converged: false,
                    shouldRefine: true,
                    hasExecutionError: false,
                    hasRequiredUnavailable: false,
                    hasInvariantViolation: false,
                    hasBlockedResults: true,
                    missingRequiredOracles: [],
                    duplicateOracles: [],
                    requirementMismatches: [],
                    requiredFailureOracles: ['BUILD_SYNTAX'],
                    requiredExecutionErrorOracles: [],
                    requiredUnavailableOracles: [],
                    blockedOracles: ['SEMGREP', 'FUNCTIONAL_TEST']
                }
            })),
            session: {
                ...run.session,
                status: 'UNRESOLVED',
                autonomousStatus: 'UNRESOLVED',
                candidateVerified: false,
                autonomousRunSucceeded: false
            }
        };

        expect(() => assertStoredRunV5Invariants(unresolved)).not.toThrow();

        const wrongCause: StoredRunV5 = {
            ...unresolved,
            semanticIterations: unresolved.semanticIterations.map((iteration) => ({
                ...iteration,
                oracleObservations: iteration.oracleObservations.map((observation) =>
                    observation.oracle === 'SEMGREP'
                        ? { ...observation, blockedBy: 'SEMGREP' as const }
                        : observation
                )
            }))
        };
        expect(() => assertStoredRunV5Invariants(wrongCause)).toThrow(
            expect.objectContaining({ invariant: 'BLOCKED_ORACLE' })
        );
    });

    it('allows UNRESOLVED after an observed technical rejection without a semantic iteration', () => {
        const run = createValidRun();
        const rejectedPatch = {
            ...run.candidates[0]!.patch,
            appliedPatch: null,
            appliedPatchHash: null,
            applyMode: 'NOT_APPLICABLE' as const,
            finalAutonomousVerifiedPatchHash: null
        };
        const rejected: StoredRunV5 = {
            ...run,
            metadata: {
                ...run.metadata,
                status: 'UNRESOLVED'
            },
            technicalAttempts: [{
                ...run.technicalAttempts[0]!,
                outcome: 'CANDIDATE_REJECTED',
                error: {
                    phase: 'PATCH_VALIDATION',
                    category: 'PATCH_NOT_APPLICABLE',
                    message: 'No applicable candidate was produced.',
                    recoverable: true
                }
            }],
            candidates: [{
                ...run.candidates[0]!,
                applicability: {
                    status: 'FAIL',
                    reason: 'No applicable candidate was produced.'
                },
                patch: rejectedPatch
            }],
            semanticIterations: [],
            session: {
                ...run.session,
                status: 'UNRESOLVED',
                autonomousStatus: 'UNRESOLVED',
                candidateVerified: false,
                autonomousRunSucceeded: false,
                finalPatch: ''
            }
        };

        expect(() => assertStoredRunV5Invariants(rejected)).not.toThrow();
    });

    it('does not create a candidate for a model failure', () => {
        const run = createValidRun();
        const failure = {
            phase: 'INSPECTION' as const,
            category: 'MODEL_GENERATION_FAILURE' as const,
            message: 'Model request failed.',
            recoverable: false
        };
        const failed: StoredRunV5 = {
            ...run,
            metadata: {
                ...run.metadata,
                status: 'INFRASTRUCTURE_ERROR'
            },
            coderInvocations: [{
                invocationId: 'coder-1',
                semanticIterationTarget: 1,
                attempt: 1,
                invocationObserved: true,
                outcome: 'MODEL_FAILURE',
                error: failure,
                usage
            }],
            technicalAttempts: [{
                technicalAttempt: 1,
                semanticIterationTarget: 1,
                coderInvocationId: 'coder-1',
                outcome: 'MODEL_FAILURE',
                candidateOrdinal: null,
                error: failure
            }],
            candidates: [],
            semanticIterations: [],
            session: {
                ...run.session,
                status: 'INFRASTRUCTURE_ERROR',
                autonomousStatus: 'INFRASTRUCTURE_ERROR',
                candidateVerified: false,
                autonomousRunSucceeded: false,
                currentIteration: 0,
                failure
            }
        };

        expect(() => assertStoredRunV5Invariants(failed)).not.toThrow();
    });
});

describe('V5 deterministic hash contracts', () => {
    it('normalizes only CRLF and outer whitespace for PATCH_HASH_V1', () => {
        expect(PATCH_HASH_V1('\r\n patch \r\n')).toBe(PATCH_HASH_V1('patch'));
        expect(PATCH_HASH_V1('a  b')).not.toBe(PATCH_HASH_V1('a b'));
    });

    it('canonicalizes object keys but preserves array order and rejects undefined', () => {
        expect(canonicalJsonV1({ b: 2, a: 1 })).toBe(
            canonicalJsonV1({ a: 1, b: 2 })
        );
        expect(CONFIG_FINGERPRINT_V1(configPayload)).toMatch(/^[a-f0-9]{64}$/);
        expect(CONFIG_FINGERPRINT_V1({
            ...configPayload,
            semgrepProfileConfigs: ['auto', 'p/security-audit']
        })).not.toBe(CONFIG_FINGERPRINT_V1(configPayload));
        expect(canonicalJsonV1(['a', 'b'])).not.toBe(canonicalJsonV1(['b', 'a']));
        expect(() => canonicalJsonV1({ value: undefined })).toThrow(
            'payload.value must not be undefined.'
        );
    });

    it('normalizes fingerprint paths to forward slashes', () => {
        expect(normalizeFingerprintPathV1('src\\nested\\file.ts')).toBe(
            'src/nested/file.ts'
        );
    });
});
