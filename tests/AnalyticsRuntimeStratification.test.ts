import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import type { ExperimentMode } from '../src/types/analytics.js';
import type { ReplicationIdentityV5, RuntimeIdentityV5, StoredRunV5 } from '../src/types/experimentV5.js';
import { TelemetryStorage, type StoredRunV5SaveContext } from '../src/telemetry/TelemetryStorage.js';
import { createPairedV5Execution, type PairedV5Execution } from './helpers/PairedV5Execution.js';
import { createPlannedExecution, fastify } from './helpers/PlannedV5Execution.js';

describe('Research Analytics runtime stratification', () => {
  let fixture: PairedV5Execution;
  let javaPairIdentity: { readonly experimentId: string; readonly blockId: string; readonly replicateId: string };
  let mixedPairIdentity: { readonly experimentId: string; readonly blockId: string; readonly replicateId: string };
  let pythonPairIdentity: { readonly experimentId: string; readonly blockId: string; readonly replicateId: string };
  let storage: TelemetryStorage;
  let createHistoryRun: StoredRunV5 | undefined;
  let createHistoryContext: StoredRunV5SaveContext | undefined;

  const clonePair = async (
    runtimeForMode: (mode: ExperimentMode) => RuntimeIdentityV5
  ) => {
    const shared = { experimentId: randomUUID(), blockId: randomUUID(), replicateId: randomUUID() };
    const context = fixture.runtime.inputs[0]?.context;
    if (!context) throw new Error('Missing fixture execution context.');
    for (const source of fixture.pair) {
      const replication: ReplicationIdentityV5 = {
        ...shared,
        treatmentOrder: source.replication.treatmentOrder
      };
      const runtimeRecords = {
        materializationBlockers: context.runtimeRecords.materializationBlockers,
        coderInvocations: source.coderInvocations,
        technicalAttempts: source.technicalAttempts,
        candidates: source.candidates,
        semanticIterations: source.semanticIterations,
        reviewerInvocations: source.reviewerInvocations,
        ...(source.observationVersion === undefined ? {} : { observationVersion: source.observationVersion }),
        ...(source.technicalGateObservations === undefined
          ? {} : { technicalGateObservations: source.technicalGateObservations })
      };
      const { runId: _previousRunId, ...sessionWithoutRunId } = source.session;
      await fixture.runtime.persist(sessionWithoutRunId, {
        ...context,
        mode: source.metadata.mode,
        category: source.metadata.category,
        runtimeIdentity: runtimeForMode(source.metadata.mode),
        plannedReplicationIdentity: replication,
        runtimeReplicationIdentity: replication,
        runtimeRecords
      });
    }
    return shared;
  };
  const withoutTokenUsage = (session: StoredRunV5['session']) => {
    const unavailable = (telemetry: typeof session.cumulativeTelemetry) => ({
      ...telemetry,
      promptTokens: null,
      completionTokens: null,
      tokenUsageAvailable: false,
      ...(telemetry.agentUsage === undefined ? {} : {
        agentUsage: {
          CODER: { ...telemetry.agentUsage.CODER, promptTokens: null, completionTokens: null, tokenUsageAvailable: false },
          REVIEWER: { ...telemetry.agentUsage.REVIEWER, promptTokens: null, completionTokens: null, tokenUsageAvailable: false }
        }
      })
    });
    return {
      ...session,
      cumulativeTelemetry: unavailable(session.cumulativeTelemetry),
      iterations: session.iterations.map((iteration) => ({
        ...iteration,
        telemetry: unavailable(iteration.telemetry),
        ...(iteration.agentUsage === undefined ? {} : {
          agentUsage: {
            CODER: { ...iteration.agentUsage.CODER, promptTokens: null, completionTokens: null, tokenUsageAvailable: false },
            REVIEWER: { ...iteration.agentUsage.REVIEWER, promptTokens: null, completionTokens: null, tokenUsageAvailable: false }
          }
        })
      }))
    };
  };

  beforeAll(async () => {
    const createRuntime = await createPlannedExecution({ category: 'CREATE' });
    try {
      const response = await createRuntime.execute('runtime-create-legacy');
      expect(response.statusCode).toBe(200);
      const runId = response.json<{ readonly runId: string }>().runId;
      const createRun = await createRuntime.storage.getRun(runId);
      const createContext = createRuntime.inputs[0]?.context;
      if (createRun?.schemaVersion !== 5 || !createContext) throw new Error('Missing CREATE history fixture.');
      createHistoryRun = createRun;
      createHistoryContext = createContext;
    } finally {
      await createRuntime.cleanup();
    }

    fixture = await createPairedV5Execution();
    storage = fixture.runtime.storage;
    pythonPairIdentity = await clonePair(() => ({ runtime: 'PYTHON_PYTEST', identityObserved: true }));
    javaPairIdentity = await clonePair(() => ({ runtime: 'JAVA_JUNIT', identityObserved: true }));
    mixedPairIdentity = await clonePair((mode) => ({
      runtime: mode === 'BASELINE' ? 'JAVA_JUNIT' : 'PYTHON_PYTEST',
      identityObserved: true
    }));

    const legacyRepair = fixture.singleton.find((run) => run.metadata.category === 'REPAIR');
    const context = fixture.runtime.inputs[0]?.context;
    if (!legacyRepair || !context) throw new Error('Missing legacy-compatible fixture inputs.');
    await storage.saveLegacyRun(withoutTokenUsage(legacyRepair.session), legacyRepair.metadata.mode, context.modelConfig,
      legacyRepair.metadata.category, context.experimentProfile, context.targetSources, context.testSources);
    if (!createHistoryRun || !createHistoryContext) throw new Error('Missing captured CREATE history fixture.');
    await storage.saveLegacyRun(withoutTokenUsage(createHistoryRun.session), createHistoryRun.metadata.mode,
      createHistoryContext.modelConfig, createHistoryRun.metadata.category, createHistoryContext.experimentProfile,
      createHistoryContext.targetSources, createHistoryContext.testSources);
  }, 180_000);

  afterAll(async () => {
    await fixture?.runtime.cleanup();
  });

  it('filters Python, Java, all-runtime, and unknown history from authoritative runtime identity', async () => {
    const all = await storage.listRuns();
    const python = await storage.listRuns({ runtime: 'PYTHON_PYTEST' });
    const java = await storage.listRuns({ runtime: 'JAVA_JUNIT' });
    const unknown = await storage.listRuns({ runtime: 'UNKNOWN' });

    expect(all).toHaveLength(12);
    expect(python).toHaveLength(3);
    expect(python.every((run) => run.runtime === 'PYTHON_PYTEST')).toBe(true);
    expect(java).toHaveLength(3);
    expect(java.every((run) => run.runtime === 'JAVA_JUNIT')).toBe(true);
    expect(unknown).toHaveLength(6);
    expect(unknown.every((run) => run.runtime === 'UNKNOWN')).toBe(true);
    expect(unknown.filter((run) => run.schemaVersion !== 5)).toHaveLength(2);
    expect(unknown.filter((run) => run.schemaVersion === 5)).toHaveLength(4);
    expect(python.some((run) => run.schemaVersion !== 5)).toBe(false);
    expect(java.some((run) => run.schemaVersion !== 5)).toBe(false);
  });

  it('composes runtime, CREATE/REPAIR, and Baseline/Multi-Agent filters', async () => {
    expect(await storage.listRuns({ runtime: 'JAVA_JUNIT', category: 'REPAIR', mode: 'BASELINE' })).toHaveLength(2);
    expect(await storage.listRuns({ runtime: 'JAVA_JUNIT', category: 'REPAIR', mode: 'MULTI_AGENT' })).toHaveLength(1);
    expect(await storage.listRuns({ runtime: 'UNKNOWN', category: 'CREATE' })).toHaveLength(1);
    expect(await storage.listRuns({ runtime: 'JAVA_JUNIT', category: 'CREATE' })).toHaveLength(0);
    expect(await storage.listRuns({ runtime: 'PYTHON_PYTEST', category: 'REPAIR', mode: 'BASELINE' })).toHaveLength(1);
  });

  it('filters V5 authoritative pairs by both treatments’ authoritative runtime', async () => {
    const unfiltered = await storage.getAggregatedMetrics();
    const python = (await storage.getAggregatedMetrics({ runtime: 'PYTHON_PYTEST' })).authoritativePairing;
    const java = (await storage.getAggregatedMetrics({ runtime: 'JAVA_JUNIT' })).authoritativePairing;
    if (!python || !java) throw new Error('Missing authoritative pairing report.');

    expect(unfiltered.authoritativePairing?.pairs.map((pair) => pair.experimentId))
      .toContain(pythonPairIdentity.experimentId);
    expect(python.pairs.map((pair) => pair.experimentId)).toContain(pythonPairIdentity.experimentId);
    expect(java.pairs.some((pair) => pair.experimentId === javaPairIdentity.experimentId)).toBe(true);
    expect(python.pairs.some((pair) => pair.experimentId === javaPairIdentity.experimentId)).toBe(false);
    expect(java.pairs.some((pair) => pair.experimentId === pythonPairIdentity.experimentId)).toBe(false);
    expect(python.pairs.some((pair) => pair.experimentId === mixedPairIdentity.experimentId)).toBe(false);
    expect(java.pairs.some((pair) => pair.experimentId === mixedPairIdentity.experimentId)).toBe(false);
    expect(python.ledger.completePairs).toBe(1);
    expect(java.ledger.completePairs).toBe(1);
  });

  it('computes metrics and denominators from only the selected runtime population', async () => {
    const java = await storage.getAggregatedMetrics({ runtime: 'JAVA_JUNIT' });
    const unknown = await storage.getAggregatedMetrics({ runtime: 'UNKNOWN' });
    const all = await storage.getAggregatedMetrics();

    expect(java.totalRuns).toBe(3);
    expect(java.analytics?.totalRuns).toBe(3);
    expect(java.analytics?.metrics.tokens.denominator).toBe(3);
    expect(java.modes.BASELINE.runCount).toBe(2);
    expect(java.modes.MULTI_AGENT.runCount).toBe(1);
    expect(unknown.totalRuns).toBe(6);
    expect(unknown.analytics?.metrics.tokens.denominator).toBe(4);
    expect(all.totalRuns).toBe(12);
  });

  it('validates and forwards runtime filters through summary, history, and legacy comparison routes', async () => {
    const report = await storage.getAggregatedMetrics({ runtime: 'JAVA_JUNIT' });
    const summarySpy = jest.spyOn(TelemetryStorage.prototype, 'getAggregatedMetrics').mockResolvedValue(report);
    const summaryResponse = await fastify.inject({ method: 'GET', url: '/api/analytics/summary?runtime=JAVA_JUNIT' });
    expect(summaryResponse.statusCode).toBe(200);
    expect(summarySpy).toHaveBeenCalledWith({ runtime: 'JAVA_JUNIT' }, expect.any(Function));
    const invalidResponse = await fastify.inject({ method: 'GET', url: '/api/analytics/summary?runtime=TYPESCRIPT_JEST' });
    expect(invalidResponse.statusCode).toBe(400);
    summarySpy.mockRestore();

    const javaRuns = await storage.listRuns({ runtime: 'JAVA_JUNIT' });
    const historySpy = jest.spyOn(TelemetryStorage.prototype, 'listRuns').mockResolvedValue(javaRuns);
    const historyResponse = await fastify.inject({
      method: 'GET', url: '/api/analytics/history?runtime=JAVA_JUNIT&diagnostics=true'
    });
    expect(historyResponse.statusCode).toBe(200);
    expect(historySpy).toHaveBeenCalledWith({ runtime: 'JAVA_JUNIT' }, expect.any(Function));
    historySpy.mockRestore();

    const compareSpy = jest.spyOn(TelemetryStorage.prototype, 'compareTask')
      .mockResolvedValue({ baseline: null, multiAgent: null });
    const compareResponse = await fastify.inject({
      method: 'GET', url: '/api/analytics/compare/legacy-task?runtime=UNKNOWN'
    });
    expect(compareResponse.statusCode).toBe(404);
    expect(compareSpy).toHaveBeenCalledWith('legacy-task', { runtime: 'UNKNOWN' });
    compareSpy.mockRestore();
  });
});
