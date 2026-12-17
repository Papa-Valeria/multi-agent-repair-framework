import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import type { StoredRunV5SaveContext } from '../src/telemetry/TelemetryStorage.js';
import { createSingleTreatmentExecutionPlan } from '../src/experiments/ReplicationExecutionPlan.js';
import { createFixtureIdentity } from '../src/experiments/FixtureIdentity.js';
import { CONFIG_FINGERPRINT_V1 } from '../src/types/experimentV5.js';
import type { ExperimentProfileV3 } from '../src/types/analytics.js';
import type {
    ConfigFingerprintPayloadV1,
    StoredRunV5
} from '../src/types/experimentV5.js';
import type { WorkbenchSessionState } from '../src/types/domain.js';
import type { V5RuntimeRecords } from '../src/types/experimentV5Runtime.js';

const RUN_ID = '123e4567-e89b-42d3-a456-426614174000';
const CONTENT_HASH = 'a'.repeat(64);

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

const semgrepConfig = {
    command: 'semgrep',
    timeoutMs: 30_000,
    envAllowList: []
} as const;

const fingerprintPayload: ConfigFingerprintPayloadV1 = {
    fixtureId: 'fixture-1',
    fixtureVersion: '1.0.0',
    fixtureContentHash: CONTENT_HASH,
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
    buildOracleConfig,
    functionalTestOracleConfig,
    semgrepConfig,
    modelConfig: {
        baseUrl: 'http://localhost:11434/v1',
        modelName: 'model-v1',
        seed: 1,
        temperature: 0,
        topP: 1,
        inferenceTimeoutMs: 60_000
    },
    runtimeIdentity: {
        runtime: 'test-runtime',
        identityObserved: true
    },
    maxTechnicalAttempts: 2
};

const createStoredRunV5 = (): StoredRunV5 => {
    const session: WorkbenchSessionState = {
        taskId: 'task-1',
        runId: RUN_ID,
        issueSpec: 'Test persisted V5 reading.',
        category: 'REPAIR',
        status: 'FAILED',
        autonomousStatus: 'FAILED',
        finalizationStatus: 'NOT_FINALIZED',
        candidateVerified: false,
        autonomousRunSucceeded: false,
        targetFiles: [],
        testFiles: [],
        currentIteration: 0,
        maxIterations: 1,
        iterations: [],
        cumulativeTelemetry: {
            promptTokens: null,
            completionTokens: null,
            tokenUsageAvailable: false,
            inferenceDurationMs: 0,
            oracleDurationMs: null,
            oracleDurationAvailable: false,
            orchestrationOverheadMs: 0,
            totalDurationMs: 0,
            agentUsage: {
                CODER: {
                    promptTokens: null,
                    completionTokens: null,
                    tokenUsageAvailable: false,
                    inferenceDurationMs: 0
                },
                REVIEWER: {
                    promptTokens: null,
                    completionTokens: null,
                    tokenUsageAvailable: false,
                    inferenceDurationMs: 0
                }
            }
        },
        isHumanAugmented: false,
        terminationReason: 'Model generation failed.'
    };

    return {
        schemaVersion: 5,
        metadata: {
            runId: RUN_ID,
            taskId: 'task-1',
            category: 'REPAIR',
            mode: 'MULTI_AGENT',
            timestamp: '2026-10-30T11:00:00.000Z',
            status: 'FAILED',
            inferenceTimeoutMs: 60_000
        },
        experimentProfile: {
            oracleProfileId: 'oracle-v1',
            promptProfileId: 'prompt-v1',
            semgrepProfile: {
                id: 'semgrep-v1',
                configs: ['auto']
            },
            oracleRequirements: fingerprintPayload.oracleRequirements,
            buildOracleConfig,
            functionalTestOracleConfig,
            semgrepConfig,
            modelConfig: fingerprintPayload.modelConfig,
            runtimeIdentity: fingerprintPayload.runtimeIdentity,
            fixture: {
                fixtureId: 'fixture-1',
                fixtureVersion: '1.0.0',
                taskId: 'task-1',
                category: 'REPAIR',
                targetFiles: [],
                testFiles: [],
                issueSpec: 'Test persisted V5 reading.',
                contentHash: CONTENT_HASH
            },
            limits: {
                maxTechnicalAttempts: 2,
                semanticIterationTarget: 1
            },
            configFingerprintPayload: fingerprintPayload,
            configFingerprint:
                CONFIG_FINGERPRINT_V1(fingerprintPayload)
        },
        fixtureSnapshot: {
            fixtureId: 'fixture-1',
            fixtureVersion: '1.0.0',
            manifest: {
                targetFiles: [],
                testFiles: []
            },
            contentHash: CONTENT_HASH
        },
        replication: {
            experimentId: 'fixture-experiment',
            replicateId: 'replicate-test',
            blockId: 'block-test',
            treatmentOrder: 1
        },
        coderInvocations: [],
        technicalAttempts: [],
        candidates: [],
        semanticIterations: [],
        reviewerInvocations: [],
        session
    };
};

const createSaveContext = (): StoredRunV5SaveContext => {
    const plan = createSingleTreatmentExecutionPlan('MULTI_AGENT');
    const fixtureId = createFixtureIdentity({
        category: 'REPAIR',
        issueSpec: 'Test persisted V5 writing.',
        targetSources: {},
        testSources: {}
    });
    const experimentProfile: ExperimentProfileV3 = {
        oracleProfileId: 'oracle-v1',
        promptProfileId: 'prompt-v1',
        semgrepProfileId: 'semgrep-v1',
        buildOracleConfig,
        functionalTestOracleConfig,
        semgrepConfig,
        modelConfig: fingerprintPayload.modelConfig,
        limits: {
            maxTechnicalAttempts: 2,
            maxIterations: 1
        },
        fixture: {
            id: fixtureId,
            taskId: 'task-1',
            category: 'REPAIR',
            targetFiles: [],
            testFiles: [],
            issueSpec: 'Test persisted V5 writing.'
        }
    };
    const runtimeRecords: V5RuntimeRecords = {
        coderInvocations: [],
        technicalAttempts: [],
        candidates: [],
        semanticIterations: [],
        reviewerInvocations: [],
        materializationBlockers: []
    };
    return {
        mode: 'MULTI_AGENT',
        modelConfig: fingerprintPayload.modelConfig,
        category: 'REPAIR',
        experimentProfile,
        targetSources: {},
        testSources: {},
        fixtureVersion: '1.0.0',
        runtimeIdentity: {
            runtime: 'test-runtime',
            identityObserved: true
        },
        semgrepProfile: {
            id: 'semgrep-v1',
            configs: ['auto']
        },
        oracleRequirements: fingerprintPayload.oracleRequirements,
        plannedReplicationIdentity: plan.replication,
        runtimeReplicationIdentity: plan.replication,
        runtimeRecords
    };
};

describe('TelemetryStorage V5 read/replay', () => {
    let storageDirectory: string;

    const writeArtifact = async (
        run: StoredRunV5
    ): Promise<void> => {
        await fs.writeFile(
            path.join(storageDirectory, `${run.metadata.runId}.json`),
            `${JSON.stringify(run, null, 2)}\n`,
            'utf8'
        );
    };

    beforeEach(async () => {
        storageDirectory = await fs.mkdtemp(
            path.join(os.tmpdir(), 'telemetry-storage-v5-')
        );
        storage = new TelemetryStorage(storageDirectory);
    });

    afterEach(async () => {
        await fs.rm(storageDirectory, {
            recursive: true,
            force: true
        });
    });

    let storage: TelemetryStorage;

    it('reads and parses V5 without converting it to a legacy schema', async () => {
        const source = createStoredRunV5();
        await writeArtifact(source);

        const loaded = await storage.getRun(RUN_ID);

        expect(loaded).toEqual(source);
        expect(loaded?.schemaVersion).toBe(5);
        expect(await fs.readdir(storageDirectory)).toHaveLength(1);
    });

    it('labels unsupported V5 runtime identity as UNKNOWN instead of inferring a supported runtime', async () => {
        await writeArtifact(createStoredRunV5());

        const all = await storage.listRuns();
        const unknown = await storage.listRuns({ runtime: 'UNKNOWN' });
        const java = await storage.listRuns({ runtime: 'JAVA_JUNIT' });

        expect(all[0]?.runtime).toBe('UNKNOWN');
        expect(unknown).toHaveLength(1);
        expect(java).toHaveLength(0);
    });

    it('saves a planned run as V5 and preserves its assigned identity through read', async () => {
        const source = createStoredRunV5().session;
        const context = createSaveContext();
        const runId = await storage.saveRun(source, context);

        const loaded = await storage.getRun(runId);
        expect(loaded?.schemaVersion).toBe(5);
        if (loaded?.schemaVersion !== 5) {
            throw new Error('Expected the planned run to be persisted as V5.');
        }
        expect(loaded.metadata.runId).toBe(runId);
        expect(loaded.session.runId).toBe(runId);
        expect(loaded.replication).toEqual(
            context.plannedReplicationIdentity
        );
        expect(loaded.replication).toEqual(
            context.runtimeReplicationIdentity
        );
        expect(loaded.experimentProfile.configFingerprint).toBe(
            CONFIG_FINGERPRINT_V1(
                loaded.experimentProfile.configFingerprintPayload
            )
        );
        const files = await fs.readdir(storageDirectory);
        expect(files).toHaveLength(1);
        expect(files[0]).toContain(runId);
    });

    it('rejects a blocked V5 materialization without writing or downgrading', async () => {
        const context = createSaveContext();
        const invalidContext: StoredRunV5SaveContext = {
            ...context,
            runtimeRecords: {
                ...context.runtimeRecords,
                materializationBlockers: [
                    'Required runtime evidence is unavailable.'
                ]
            }
        };

        await expect(
            storage.saveRun(createStoredRunV5().session, invalidContext)
        ).rejects.toThrow('Required runtime evidence is unavailable.');
        expect(await fs.readdir(storageDirectory)).toHaveLength(0);
    });

    it('rejects runtime identity that differs from the authoritative plan before writing', async () => {
        const context = createSaveContext();
        await expect(
            storage.saveRun(createStoredRunV5().session, {
                ...context,
                runtimeReplicationIdentity: {
                    ...context.runtimeReplicationIdentity,
                    replicateId: 'different-replicate'
                }
            })
        ).rejects.toThrow(
            'La replication identity runtime differisce dal piano autorevole.'
        );
        expect(await fs.readdir(storageDirectory)).toHaveLength(0);
    });

    it('returns a deterministic replay representation across repeated reads', async () => {
        await writeArtifact(createStoredRunV5());

        const first = await storage.getRun(RUN_ID);
        const second = await storage.getRun(RUN_ID);

        expect(second).toEqual(first);
    });

    it('rejects malformed V5 instead of retrying it as a legacy artifact', async () => {
        const invalid: StoredRunV5 = {
            ...createStoredRunV5(),
            replication: {
                experimentId: 'fixture-experiment',
                replicateId: 'replicate-test',
                blockId: 'block-test',
                treatmentOrder: 0
            }
        };
        await writeArtifact(invalid);

        await expect(storage.getRun(RUN_ID)).rejects.toMatchObject({
            invariant: 'REPLICATION_IDENTITY'
        });
    });

    it('persists finalization changes without rewriting autonomous history', async () => {
        const source = createStoredRunV5();
        await writeArtifact(source);
        const finalized: WorkbenchSessionState = {
            ...source.session,
            finalizationStatus: 'REJECTED',
            rollbackResult: {
                status: 'SUCCESS',
                initialHead: '1'.repeat(40),
                finalHead: '1'.repeat(40),
                repositoryClean: true,
                workingTreeStatus: ''
            }
        };

        await storage.updateRun(RUN_ID, finalized);

        const reloaded = await storage.getRun(RUN_ID);
        expect(reloaded?.schemaVersion).toBe(5);
        if (reloaded?.schemaVersion !== 5) {
            throw new Error('Il run deve restare StoredRunV5.');
        }
        expect(reloaded.session.status).toBe(source.session.status);
        expect(reloaded.session.autonomousStatus).toBe(
            source.session.autonomousStatus
        );
        expect(reloaded.session.terminationReason).toBe(
            source.session.terminationReason
        );
        expect(reloaded.session.finalizationStatus).toBe('REJECTED');
        expect(reloaded.semanticIterations).toEqual(source.semanticIterations);
        expect(reloaded.technicalAttempts).toEqual(source.technicalAttempts);
    });

    it('does not persist Human-Augmented provenance before finalization', async () => {
        const source = createStoredRunV5();
        await writeArtifact(source);
        const filePath = path.join(
            storageDirectory,
            `${RUN_ID}.json`
        );
        const before = await fs.readFile(filePath, 'utf8');

        await expect(storage.updateRun(RUN_ID, {
            ...source.session,
            isHumanAugmented: true,
            finalPatch: 'pending human edit'
        })).rejects.toThrow(
            'non può registrare provenance Human-Augmented prima della finalizzazione.'
        );

        expect(await fs.readFile(filePath, 'utf8')).toBe(before);
    });
});
