import { expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { CoderAgent } from '../../src/agents/CoderAgent.js';
import { ReviewerAgent } from '../../src/agents/ReviewerAgent.js';
import { GitManager } from '../../src/git/GitManager.js';
import { OpenAICompatibleClient } from '../../src/inference/OpenAICompatibleClient.js';
import { ContextBuilder } from '../../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../../src/orchestration/RefinementFSM.js';
import { TelemetryTracker } from '../../src/telemetry/TelemetryTracker.js';
import type { WorkbenchSessionState } from '../../src/types/domain.js';
import { PATCH_HASH_V1, type StoredRunV5 } from '../../src/types/experimentV5.js';
import { BuildSyntaxOracle } from '../../src/verification/BuildSyntaxOracle.js';
import { SemgrepEngine } from '../../src/verification/SemgrepEngine.js';
import { TestHarness } from '../../src/verification/TestHarness.js';
import { createPlannedExecution, repairPatch } from './PlannedV5Execution.js';

export async function createPairedV5Execution() {
  const runtime = await createPlannedExecution({ completions: [repairPatch('null')] });
  const read = async (id: string) => {
    const run = await runtime.storage.getRun(id);
    if (run?.schemaVersion !== 5) throw new Error('Expected runtime-produced V5.');
    return run;
  };
  try {
    const first = await runtime.execute('phase13-paired-task');
    expect(first.statusCode).toBe(200);
    const singletonBaseline = await read(first.json<WorkbenchSessionState>().runId!);
    runtime.payload.executionMode = 'MULTI_AGENT';
    runtime.remaining.push(repairPatch());
    const second = await runtime.execute('phase13-paired-task');
    expect(second.statusCode).toBe(200);
    const singletonMulti = await read(second.json<WorkbenchSessionState>().runId!);
    const context = runtime.inputs[0]!.context;
    const shared = Object.freeze({ experimentId: randomUUID(), blockId: randomUUID(), replicateId: randomUUID() });
    const plans = (['BASELINE', 'MULTI_AGENT'] as const).map((mode, index) => Object.freeze({
      mode, replication: Object.freeze({ ...shared, treatmentOrder: index + 1 })
    }));
    const pair: StoredRunV5[] = [];
    for (const plan of plans) {
      const tracker = new TelemetryTracker();
      const client = new OpenAICompatibleClient({
        ...context.modelConfig, model: context.modelConfig.modelName
      }, tracker);
      const fsm = new RefinementFSM('phase13-paired-task', new GitManager(runtime.repository),
        new SemgrepEngine(runtime.repository, context.experimentProfile.semgrepConfig, context.semgrepProfile),
        new TestHarness(), new BuildSyntaxOracle(runtime.repository), new CoderAgent(client),
        new ReviewerAgent(client), new ContextBuilder(runtime.repository), tracker,
        { maxIterations: 1, maxTechnicalAttempts: 1 }, undefined, plan.replication);
      runtime.remaining.push(plan.mode === 'BASELINE' ? repairPatch('null') : repairPatch());
      tracker.startRun();
      const params = {
        issueSpec: runtime.payload.issueSpec, targetFiles: runtime.payload.targetFiles,
        testFiles: runtime.payload.testFiles, category: runtime.payload.category,
        buildOracleConfig: runtime.payload.buildOracleConfig,
        functionalTestOracleConfig: { ...runtime.payload.functionalTestOracleConfig, cwd: runtime.repository }
      };
      const session = plan.mode === 'BASELINE' ? await fsm.runBaseline(params) : await fsm.runLoop(params);
      const identity = fsm.getReplicationIdentity();
      if (!identity) throw new Error('Missing deliberately preassigned Phase 13 identity.');
      const id = await runtime.persist(session, { ...context, mode: plan.mode,
        plannedReplicationIdentity: plan.replication, runtimeReplicationIdentity: identity,
        runtimeRecords: fsm.getV5RuntimeRecords() });
      pair.push(await read(id));
    }
    const finalizeBaseline = async () => {
      const before = pair.find((run) => run.metadata.mode === 'BASELINE')!;
      const git = new GitManager(runtime.repository);
      const scope = { category: before.metadata.category, targetFiles: before.session.targetFiles, testFiles: before.session.testFiles };
      const patch = repairPatch();
      const applicability = await git.evaluateApplicability(patch, scope, true);
      if (applicability.status !== 'PASS' || applicability.evidence.applyMode === 'NOT_APPLICABLE') {
        throw new Error('Human patch must pass the real applicability gate.');
      }
      await git.applyPatch(patch, scope, applicability.evidence.applyMode);
      const verification = [
        applicability,
        await new BuildSyntaxOracle(runtime.repository).evaluate({ config: runtime.payload.buildOracleConfig, required: true }),
        await new SemgrepEngine(runtime.repository, context.experimentProfile.semgrepConfig, context.semgrepProfile)
          .evaluate({ targetFiles: scope.targetFiles, patchDiff: patch, category: scope.category, required: true }),
        await new TestHarness().evaluate({ config: { ...runtime.payload.functionalTestOracleConfig, cwd: runtime.repository }, required: true })
      ];
      expect(verification.every((result) => result.status === 'PASS')).toBe(true);
      const commitHash = await git.commitChanges('Human qualification intervention', [...scope.targetFiles]);
      if (!before.session.initialHead) throw new Error('Missing original human base HEAD.');
      await runtime.finalize(before.metadata.runId, { ...before.session, finalizationStatus: 'APPROVED',
        isHumanAugmented: true, approvalCommitHash: commitHash, finalPatch: patch }, runtime.storage, {
        owner: 'HUMAN', baseCommitHash: before.session.initialHead, patch, patchHash: PATCH_HASH_V1(patch),
        verification, commitHash
      });
      return read(before.metadata.runId);
    };
    return { runtime, pair, singleton: [singletonBaseline, singletonMulti], read, finalizeBaseline, plans };
  } catch (error) {
    await runtime.cleanup();
    throw error;
  }
}

export type PairedV5Execution = Awaited<ReturnType<typeof createPairedV5Execution>>;
