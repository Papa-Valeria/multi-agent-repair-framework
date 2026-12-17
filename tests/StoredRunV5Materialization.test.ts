import {
    afterEach,
    describe,
    expect,
    it
} from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { CoderModelInvocationError } from '../src/agents/CoderAgent.js';
import { createFixtureIdentity } from '../src/experiments/FixtureIdentity.js';
import { createSingleTreatmentExecutionPlan } from '../src/experiments/ReplicationExecutionPlan.js';
import type { ContextBuilder } from '../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../src/orchestration/RefinementFSM.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import type { CoderAgent } from '../src/agents/CoderAgent.js';
import type { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import type { GitManager } from '../src/git/GitManager.js';
import type {
    ExperimentModelConfig,
    ExperimentProfileV3
} from '../src/types/analytics.js';
import type { WorkbenchSessionState } from '../src/types/domain.js';
import type { StoredRunV5 } from '../src/types/experimentV5.js';
import type { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import { DEFAULT_ORACLE_PROFILE } from '../src/verification/OracleDecision.js';
import { DEFAULT_SEMGREP_PROFILE } from '../src/verification/SemgrepProfile.js';
import type { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import type { TestHarness } from '../src/verification/TestHarness.js';
import { PATCH_HASH_V1 } from '../src/types/experimentV5.js';

const issueSpec = 'Correct the target behavior.';
const targetSources = {
    'src/target.py': 'return False\n'
};
const testSources = {
    'tests/test_target.py': 'assert target()\n'
};
const HASH = createFixtureIdentity({
    category: 'REPAIR',
    issueSpec,
    targetSources,
    testSources
});

const modelConfig: ExperimentModelConfig = {
    baseUrl: 'http://localhost:11434/v1',
    modelName: 'model-v1',
    seed: 1,
    temperature: 0,
    topP: 1,
    inferenceTimeoutMs: 60_000
};

const buildOracleConfig = {
    command: 'npm',
    args: ['run', 'build'],
    timeoutMs: 30_000,
    envAllowList: []
} as const;

const functionalTestOracleConfig = {
    command: 'npm',
    args: ['test'],
    cwd: '.',
    timeoutMs: 30_000,
    oracleFiles: [],
    envAllowList: [],
    expectedExitPolicy: {
        passExitCodes: [0],
        failExitCodes: [1],
        executionErrorExitCodes: []
    },
    allowImplicitDiscovery: true
} as const;

const experimentProfile: ExperimentProfileV3 = {
    oracleProfileId: DEFAULT_ORACLE_PROFILE.id,
    promptProfileId: 'default-prompt',
    semgrepProfileId: DEFAULT_SEMGREP_PROFILE.id,
    buildOracleConfig,
    functionalTestOracleConfig,
    semgrepConfig: {
        command: 'semgrep',
        timeoutMs: 60_000,
        envAllowList: []
    },
    modelConfig,
    limits: {
        maxIterations: 1,
        maxTechnicalAttempts: 1
    },
    fixture: {
        id: HASH,
        taskId: 'task-v5',
        category: 'REPAIR',
        targetFiles: ['src/target.py'],
        testFiles: ['tests/test_target.py'],
        issueSpec
    }
};

describe('StoredRunV5 materialization', () => {
    let storageDirectory: string;

    afterEach(async () => {
        if (storageDirectory !== undefined) {
            await fs.rm(storageDirectory, {
                recursive: true,
                force: true
            });
        }
    });

    it('roundtrips planned identity and actual Coder failure records without replaying execution', async () => {
        storageDirectory = await fs.mkdtemp(
            path.join(os.tmpdir(), 'stored-run-v5-materialization-')
        );
        const plan = createSingleTreatmentExecutionPlan('BASELINE');
        const tracker = new TelemetryTracker();
        tracker.startRun();
        let coderCalls = 0;
        const gitManager = {
            getHead: async () => 'initial-head',
            assertWorkingTreeClean: async () => undefined
        };
        const coder = {
            generatePatch: async () => {
                coderCalls += 1;
                tracker.recordLLMUsage('CODER', null, null, 0);
                throw new CoderModelInvocationError('model unavailable');
            }
        };
        const contextBuilder = {
            buildInitialPayload: async () => 'initial request'
        };
        const fsm = new RefinementFSM(
            'task-v5',
            gitManager as unknown as GitManager,
            {} as unknown as SemgrepEngine,
            {} as unknown as TestHarness,
            {} as unknown as BuildSyntaxOracle,
            coder as unknown as CoderAgent,
            {} as unknown as ReviewerAgent,
            contextBuilder as unknown as ContextBuilder,
            tracker,
            {
                maxIterations: 1,
                maxTechnicalAttempts: 1
            },
            undefined,
            plan.replication
        );

        const session: WorkbenchSessionState = await fsm.runBaseline({
            issueSpec,
            targetFiles: experimentProfile.fixture.targetFiles,
            testFiles: experimentProfile.fixture.testFiles,
            category: 'REPAIR'
        });
        const runtimeReplicationIdentity = fsm.getReplicationIdentity();
        if (runtimeReplicationIdentity === undefined) {
            throw new Error('Expected the FSM to retain the planned identity.');
        }
        const runtimeRecords = fsm.getV5RuntimeRecords();
        const storage = new TelemetryStorage(storageDirectory);
        const runId = await storage.saveRun(session, {
            mode: 'BASELINE',
            modelConfig,
            category: 'REPAIR',
            experimentProfile,
            targetSources,
            testSources,
            fixtureVersion: '1.0.0',
            runtimeIdentity: {
                runtime: process.version,
                identityObserved: true
            },
            semgrepProfile: DEFAULT_SEMGREP_PROFILE,
            oracleRequirements: DEFAULT_ORACLE_PROFILE.requirements,
            plannedReplicationIdentity: plan.replication,
            runtimeReplicationIdentity,
            runtimeRecords
        });

        const firstRead = await storage.getRun(runId);
        const secondRead = await storage.getRun(runId);
        expect(firstRead?.schemaVersion).toBe(5);
        if (firstRead?.schemaVersion !== 5) {
            throw new Error('Expected the planned execution to persist as V5.');
        }
        expect(secondRead).toEqual(firstRead);
        expect(firstRead.replication).toEqual(plan.replication);
        expect(firstRead.metadata.runId).toBe(runId);
        expect(firstRead.coderInvocations).toHaveLength(1);
        expect(firstRead.coderInvocations[0]).toMatchObject({
            invocationObserved: true,
            outcome: 'MODEL_FAILURE',
            attempt: 1,
            semanticIterationTarget: 1,
            usage: {
                promptTokens: null,
                completionTokens: null,
                tokenUsageAvailable: false
            }
        });
        expect(firstRead.technicalAttempts).toHaveLength(1);
        expect(firstRead.technicalAttempts[0]).toMatchObject({
            technicalAttempt: 1,
            coderInvocationId: firstRead.coderInvocations[0]?.invocationId,
            outcome: 'MODEL_FAILURE',
            candidateOrdinal: null
        });
        expect(coderCalls).toBe(1);
    });

    it('roundtrips an applied candidate with observed Oracle execution failure', async () => {
        storageDirectory = await fs.mkdtemp(
            path.join(os.tmpdir(), 'stored-run-v5-candidate-')
        );
        const plan = createSingleTreatmentExecutionPlan('MULTI_AGENT');
        const tracker = new TelemetryTracker();
        tracker.startRun();
        let applicabilityCalls = 0;
        const runExperimentProfile: ExperimentProfileV3 = {
            ...experimentProfile,
            limits: {
                ...experimentProfile.limits,
                maxTechnicalAttempts: 2
            }
        };
        const rawPatch = [
            '--- a/src/target.py',
            '+++ b/src/target.py',
            '@@ -1 +1 @@',
            '-return False',
            '+return True'
        ].join('\n');
        const gitManager = {
            getHead: async () => 'initial-head',
            assertWorkingTreeClean: async () => undefined,
            computePatchHash: (patch: string) => PATCH_HASH_V1(patch),
                evaluateApplicability: async () => {
                    applicabilityCalls += 1;
                    return applicabilityCalls === 1
                        ? {
                            oracle: 'APPLICABILITY' as const,
                            status: 'FAIL' as const,
                            required: true,
                            durationMs: 0,
                            summary: 'First candidate was rejected.',
                            evidence: {
                                applyMode: 'NOT_APPLICABLE' as const,
                                patchHash: PATCH_HASH_V1(rawPatch),
                                reason: 'First candidate was rejected.'
                            }
                        }
                        : {
                            oracle: 'APPLICABILITY' as const,
                            status: 'PASS' as const,
                            required: true,
                            durationMs: 0,
                            summary: 'Patch is applicable.',
                            evidence: {
                                applyMode: 'GIT' as const,
                                patchHash: PATCH_HASH_V1(rawPatch)
                            }
                        };
                },
                applyPatch: async () => 'GIT' as const,
                rollback: async () => ({
                    status: 'SUCCESS' as const,
                    initialHead: 'initial-head',
                    finalHead: 'initial-head',
                    repositoryClean: true,
                    workingTreeStatus: ''
                }),
                normalizeRejectedPatch: async () => null
        };
        let coderCalls = 0;
        const coder = {
            generatePatch: async () => {
                coderCalls += 1;
                tracker.recordLLMUsage(
                    'CODER',
                    coderCalls === 1 ? 0 : 12,
                    coderCalls === 1 ? 0 : 4,
                    coderCalls === 1 ? 0 : 9
                );
                return rawPatch;
            }
        };
        const buildSyntaxOracle = {
            evaluate: async () => ({
                oracle: 'BUILD_SYNTAX' as const,
                status: 'EXECUTION_ERROR' as const,
                required: true,
                durationMs: 0,
                summary: 'Build process did not execute.',
                evidence: {
                    command: 'npm',
                    args: ['run', 'build'],
                    cwd: '.',
                    timeoutMs: 30_000,
                    envAllowList: [],
                    exitCode: null,
                    timedOut: false,
                    stdout: '',
                    stderr: '',
                    stdoutTruncated: false,
                    stderrTruncated: false,
                    executionError: 'Spawn failure.'
                }
            })
        };
        const fsm = new RefinementFSM(
            'task-v5',
            gitManager as unknown as GitManager,
            {} as unknown as SemgrepEngine,
            {} as unknown as TestHarness,
            buildSyntaxOracle as unknown as BuildSyntaxOracle,
            coder as unknown as CoderAgent,
            {} as unknown as ReviewerAgent,
            {
                buildInitialPayload: async () => 'initial request',
                buildTechnicalRetryPayload: () => 'retry request'
            } as unknown as ContextBuilder,
            tracker,
            {
                maxIterations: 1,
                maxTechnicalAttempts: 2
            },
            undefined,
            plan.replication
        );
        const session = await fsm.runLoop({
            issueSpec,
            targetFiles: ['src/target.py'],
            testFiles: ['tests/test_target.py'],
            category: 'REPAIR'
        });
        const runtimeReplicationIdentity = fsm.getReplicationIdentity();
        if (runtimeReplicationIdentity === undefined) {
            throw new Error('Expected the FSM to retain the planned identity.');
        }
        const runtimeRecords = fsm.getV5RuntimeRecords();
        expect(runtimeRecords.coderInvocations).toHaveLength(2);
        expect(runtimeRecords.technicalAttempts).toHaveLength(2);
        expect(runtimeRecords.candidates).toHaveLength(2);
        expect(runtimeRecords.materializationBlockers).toEqual([]);
        expect(runtimeRecords.candidates[0]?.patch).toMatchObject({
            rawPatch,
            rawPatchHash: PATCH_HASH_V1(rawPatch),
            normalization: 'NONE',
            normalizedPatch: null,
            normalizedPatchHash: null,
            appliedPatch: null,
            appliedPatchHash: null,
            applyMode: 'NOT_APPLICABLE',
            finalAutonomousVerifiedPatchHash: null
        });
        expect(runtimeRecords.candidates[1]?.patch.appliedPatch).toBe(rawPatch);
        expect(runtimeRecords.semanticIterations).toHaveLength(1);
        expect(runtimeRecords.semanticIterations[0]?.candidateOrdinal).toBe(2);
        expect(runtimeRecords.semanticIterations[0]?.oracleObservations).toMatchObject([
            {
                oracle: 'APPLICABILITY',
                status: 'PASS',
                executionObserved: true,
                metricsObserved: true,
                durationMs: 0
            },
            {
                oracle: 'BUILD_SYNTAX',
                status: 'EXECUTION_ERROR',
                executionObserved: true,
                metricsObserved: false,
                durationMs: 0
            },
            {
                oracle: 'SEMGREP',
                status: 'BLOCKED',
                executionObserved: false,
                metricsObserved: false,
                durationMs: 0,
                blockedBy: 'BUILD_SYNTAX'
            },
            {
                oracle: 'FUNCTIONAL_TEST',
                status: 'BLOCKED',
                executionObserved: false,
                metricsObserved: false,
                durationMs: 0,
                blockedBy: 'BUILD_SYNTAX'
            }
        ]);
        expect(runtimeRecords.technicalAttempts[0]?.candidateOrdinal).toBe(
            runtimeRecords.candidates[0]?.candidateOrdinal
        );
        expect(runtimeRecords.coderInvocations[0]?.usage).toEqual({
            promptTokens: 0,
            completionTokens: 0,
            tokenUsageAvailable: true,
            inferenceDurationMs: 0
        });
        expect(runtimeRecords.coderInvocations[1]?.usage).toEqual({
            promptTokens: 12,
            completionTokens: 4,
            tokenUsageAvailable: true,
            inferenceDurationMs: 9
        });

        const storage = new TelemetryStorage(storageDirectory);
        const runId = await storage.saveRun(
            session,
            {
                mode: 'MULTI_AGENT',
                modelConfig,
                category: 'REPAIR',
                experimentProfile: runExperimentProfile,
                targetSources,
                testSources,
                fixtureVersion: '1.0.0',
                runtimeIdentity: {
                    runtime: process.version,
                    identityObserved: true
                },
                semgrepProfile: DEFAULT_SEMGREP_PROFILE,
                oracleRequirements: DEFAULT_ORACLE_PROFILE.requirements,
                plannedReplicationIdentity: plan.replication,
                runtimeReplicationIdentity,
                runtimeRecords
            }
        );
        const loaded = await storage.getRun(runId);
        expect(loaded?.schemaVersion).toBe(5);
        expect(await storage.getRun(runId)).toEqual(loaded);
        if (loaded?.schemaVersion !== 5) {
            throw new Error('Expected the applied candidate to persist as V5.');
        }
        expect(loaded.replication).toEqual(plan.replication);
        expect(loaded.candidates).toEqual(runtimeRecords.candidates);
        expect(loaded.semanticIterations).toEqual(
            runtimeRecords.semanticIterations
        );
        expect(loaded.fixtureSnapshot.manifest).toMatchObject({
            issueSpec,
            targetSources,
            testSources
        });
        expect(loaded.session.cumulativeTelemetry).toMatchObject({
            oracleDurationMs: 0,
            oracleDurationAvailable: true
        });
        expect(loaded.semanticIterations[0]?.oracleObservations[1]).toMatchObject({
            oracle: 'BUILD_SYNTAX',
            durationMs: 0,
            executionObserved: true
        });
        expect(loaded.semanticIterations[0]?.oracleObservations[2]).toMatchObject({
            oracle: 'SEMGREP',
            durationMs: 0,
            executionObserved: false
        });
        expect(loaded.technicalAttempts[1]?.outcome).toBe(
            'ORACLE_EXECUTION_ERROR'
        );
        expect(loaded.technicalAttempts[1]?.candidateOrdinal).toBe(
            loaded.candidates[1]?.candidateOrdinal
        );
        const humanPatch = [
            '--- a/src/target.py',
            '+++ b/src/target.py',
            '@@ -1 +1 @@',
            '-return True',
            '+return False'
        ].join('\n');
        await storage.updateRun(runId, {
            ...loaded.session,
            finalizationStatus: 'APPROVED',
            approvalCommitHash: 'approved-commit',
            isHumanAugmented: true,
            finalPatch: humanPatch
        });
        const finalized = await storage.getRun(runId);
        expect(finalized?.schemaVersion).toBe(5);
        if (finalized?.schemaVersion !== 5) {
            throw new Error('Expected the finalized artifact to remain V5.');
        }
        expect(finalized.replication).toEqual(loaded.replication);
        expect(finalized.metadata.runId).toBe(loaded.metadata.runId);
        expect(finalized.coderInvocations).toEqual(loaded.coderInvocations);
        expect(finalized.technicalAttempts).toEqual(loaded.technicalAttempts);
        expect(finalized.semanticIterations).toEqual(loaded.semanticIterations);
        expect(finalized.reviewerInvocations).toEqual(
            loaded.reviewerInvocations
        );
        expect(finalized.candidates[1]?.patch.appliedPatch).toBe(
            loaded.candidates[1]?.patch.appliedPatch
        );
        expect(finalized.candidates[1]?.patch.humanOverride).toEqual({
            patch: humanPatch,
            patchHash: PATCH_HASH_V1(humanPatch)
        });
        const [artifactName] = await fs.readdir(storageDirectory);
        if (artifactName === undefined) {
            throw new Error('Expected the finalized artifact to remain present.');
        }
        const artifactPath = path.join(storageDirectory, artifactName);
        const malformed = JSON.parse(
            await fs.readFile(artifactPath, 'utf8')
        ) as StoredRunV5;
        const malformedCandidate = malformed.candidates[0];
        if (malformedCandidate === undefined) {
            throw new Error('Expected the artifact to contain its runtime candidate.');
        }
        await fs.writeFile(
            artifactPath,
            JSON.stringify({
                ...malformed,
                candidates: malformed.candidates.map((candidate, index) =>
                    index === 0
                        ? {
                            ...candidate,
                            patch: {
                                ...candidate.patch,
                                rawPatchHash: '0'.repeat(64)
                            }
                        }
                        : candidate
                )
            }),
            'utf8'
        );
        await expect(storage.getRun(runId)).rejects.toMatchObject({
            invariant: 'RAW_PATCH_HASH'
        });
    });
});
