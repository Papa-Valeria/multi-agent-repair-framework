import {
    describe,
    expect,
    it
} from '@jest/globals';
import { CoderAgent } from '../src/agents/CoderAgent.js';
import { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import {
    createSingleTreatmentExecutionPlan
} from '../src/experiments/ReplicationExecutionPlan.js';
import {
    OpenAICompatibleClient
} from '../src/inference/OpenAICompatibleClient.js';
import { GitManager } from '../src/git/GitManager.js';
import { ContextBuilder } from '../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../src/orchestration/RefinementFSM.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import {
    DEFAULT_SEMGREP_PROFILE
} from '../src/verification/SemgrepProfile.js';
import { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import { TestHarness } from '../src/verification/TestHarness.js';
import type { ExperimentLimits } from '../src/types/analytics.js';

const createFsmWithPlan = (
    mode: 'BASELINE' | 'MULTI_AGENT',
    plannedIdentity?: unknown
) => {
    const plan =
        createSingleTreatmentExecutionPlan(mode, plannedIdentity);
    const telemetry =
        new TelemetryTracker();
    const client =
        new OpenAICompatibleClient({
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'test-model',
            inferenceTimeoutMs: 1_000
        }, telemetry);
    const repoRoot = process.cwd();
    const limits: ExperimentLimits = {
        maxIterations: 1,
        maxTechnicalAttempts: 1
    };
    const fsm = new RefinementFSM(
        'task-independent-from-identities',
        new GitManager(repoRoot),
        new SemgrepEngine(
            repoRoot,
            {
                command: 'semgrep',
                timeoutMs: 1_000,
                envAllowList: []
            },
            DEFAULT_SEMGREP_PROFILE
        ),
        new TestHarness(),
        new BuildSyntaxOracle(repoRoot),
        new CoderAgent(client),
        new ReviewerAgent(client),
        new ContextBuilder(repoRoot),
        telemetry,
        limits,
        undefined,
        plan.replication
    );

    return { plan, fsm };
};

describe('replication identity propagation', () => {
    it.each(['BASELINE', 'MULTI_AGENT'] as const)(
        'passes the planned identity unchanged into the %s FSM',
        (mode) => {
            const { plan, fsm } = createFsmWithPlan(mode);
            const assigned =
                fsm.getReplicationIdentity();

            expect(assigned).toEqual(plan.replication);
            expect(Object.isFrozen(assigned)).toBe(true);
            expect(fsm.getReplicationIdentity()).toBe(assigned);
        }
    );

    it('keeps the assigned identity stable across repeated execution-context reads', () => {
        const { plan, fsm } =
            createFsmWithPlan('MULTI_AGENT');
        const identity =
            fsm.getReplicationIdentity();

        expect(fsm.getReplicationIdentity()).toBe(identity);
        expect(fsm.getReplicationIdentity()).toEqual(plan.replication);
    });

    it('propagates the explicitly planned identity unchanged into the FSM', () => {
        const plannedIdentity = {
            experimentId: 'shared-experiment',
            replicateId: 'shared-replicate',
            blockId: 'shared-block',
            treatmentOrder: 2
        };
        const { plan, fsm } =
            createFsmWithPlan('MULTI_AGENT', plannedIdentity);
        const propagated =
            fsm.getReplicationIdentity();

        expect(propagated).toEqual(plannedIdentity);
        expect(propagated).toEqual(plan.replication);
        expect(fsm.getReplicationIdentity()).toBe(propagated);
    });
});
