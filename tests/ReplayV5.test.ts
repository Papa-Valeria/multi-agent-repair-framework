import {
    afterEach,
    describe,
    expect,
    it
} from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createFixtureIdentity } from '../src/experiments/FixtureIdentity.js';
import { createSingleTreatmentExecutionPlan } from '../src/experiments/ReplicationExecutionPlan.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import type { StoredRunV5SaveContext } from '../src/telemetry/TelemetryStorage.js';
import type {
    ExperimentProfileV3
} from '../src/types/analytics.js';
import type { WorkbenchSessionState } from '../src/types/domain.js';
import type { V5RuntimeRecords } from '../src/types/experimentV5Runtime.js';

const targetSources = { 'src/example.ts': 'export const value = 1;\n' };
const testSources = { 'tests/example.test.ts': 'expect(value).toBe(1);\n' };
const issueSpec = 'Preserve the example fixture.';
const fixtureId = createFixtureIdentity({
    category: 'REPAIR',
    issueSpec,
    targetSources,
    testSources
});
const modelConfig = {
    baseUrl: 'http://localhost:11434/v1',
    modelName: 'model-v1',
    seed: 1,
    temperature: 0,
    topP: 1,
    inferenceTimeoutMs: 60_000
} as const;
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
    oracleFiles: ['tests/example.test.ts'],
    envAllowList: [],
    expectedExitPolicy: {
        passExitCodes: [0],
        failExitCodes: [1],
        executionErrorExitCodes: []
    },
    allowImplicitDiscovery: false
} as const;
const semgrepConfig = {
    command: 'semgrep',
    timeoutMs: 60_000,
    envAllowList: []
} as const;

const createContext = (): StoredRunV5SaveContext => {
    const plan = createSingleTreatmentExecutionPlan('BASELINE');
    const experimentProfile: ExperimentProfileV3 = {
        oracleProfileId: 'oracle-v1',
        promptProfileId: 'prompt-v1',
        semgrepProfileId: 'semgrep-v1',
        buildOracleConfig,
        functionalTestOracleConfig,
        semgrepConfig,
        modelConfig,
        limits: {
            maxIterations: 1,
            maxTechnicalAttempts: 1
        },
        fixture: {
            id: fixtureId,
            taskId: 'replay-task',
            category: 'REPAIR',
            targetFiles: Object.keys(targetSources),
            testFiles: Object.keys(testSources),
            issueSpec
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
        semgrepProfile: {
            id: 'semgrep-v1',
            configs: ['auto']
        },
        oracleRequirements: {
            APPLICABILITY: 'REQUIRED',
            BUILD_SYNTAX: 'REQUIRED',
            SEMGREP: 'REQUIRED',
            FUNCTIONAL_TEST: 'REQUIRED'
        },
        plannedReplicationIdentity: plan.replication,
        runtimeReplicationIdentity: plan.replication,
        runtimeRecords
    };
};

const createSession = (): WorkbenchSessionState => ({
    taskId: 'replay-task',
    issueSpec,
    category: 'REPAIR',
    status: 'FAILED',
    autonomousStatus: 'FAILED',
    finalizationStatus: 'NOT_FINALIZED',
    candidateVerified: false,
    autonomousRunSucceeded: false,
    targetFiles: Object.keys(targetSources),
    testFiles: Object.keys(testSources),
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
    terminationReason: 'No replay execution.'
});

describe('ReplayV5', () => {
    let storageDirectory: string;

    afterEach(async () => {
        if (storageDirectory !== undefined) {
            await fs.rm(storageDirectory, { recursive: true, force: true });
        }
    });

    it('returns deep-equivalent V5 artifacts on repeated read without invoking runtime services', async () => {
        storageDirectory = await fs.mkdtemp(
            path.join(os.tmpdir(), 'replay-v5-')
        );
        const storage = new TelemetryStorage(storageDirectory);
        const runId = await storage.saveRun(createSession(), createContext());
        const [filename] = await fs.readdir(storageDirectory);
        if (filename === undefined) {
            throw new Error('Expected the V5 artifact to be written.');
        }
        const artifactPath = path.join(
            storageDirectory,
            filename
        );
        const beforeReplay = await fs.readFile(artifactPath, 'utf8');

        const first = await storage.getRun(runId);
        const second = await storage.getRun(runId);
        const afterReplay = await fs.readFile(artifactPath, 'utf8');

        expect(second).toEqual(first);
        expect(first?.schemaVersion).toBe(5);
        if (first?.schemaVersion !== 5) throw new Error('Expected pre-amendment V5.');
        expect(first.observationVersion).toBeUndefined();
        expect(first.technicalGateObservations).toBeUndefined();
        expect(afterReplay).toBe(beforeReplay);
        expect(await fs.readdir(storageDirectory)).toHaveLength(1);
    });
});
