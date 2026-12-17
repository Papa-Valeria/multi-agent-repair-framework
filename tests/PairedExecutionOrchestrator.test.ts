import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import {
  executeAuthoritativePair,
  type PairedExecutionInput,
  type PairedExecutionRequest
} from '../src/experiments/PairedExecutionOrchestrator.js';
import {
  preparePairedRepositories,
  type PreparedPairedRepositories
} from '../src/experiments/PairedRepositoryPreparation.js';
import { acquireRepositoryGate } from '../src/git/RepositoryQuarantine.js';
import { fastify, createPlannedExecution, repairPatch, reviewerResponse, type PlannedExecution } from './helpers/PlannedV5Execution.js';
import type { StoredRunV5 } from '../src/types/experimentV5.js';

jest.setTimeout(180_000);

describe('sequential authoritative pair orchestration', () => {
  let runtime: PlannedExecution | undefined;
  const retainedPreparations: PreparedPairedRepositories[] = [];
  const quarantineGates: Array<Awaited<ReturnType<typeof acquireRepositoryGate>>> = [];

  beforeAll(async () => { await fastify.ready(); });
  afterAll(async () => { await fastify.close(); });
  afterEach(async () => {
    await Promise.all(quarantineGates.splice(0).map((gate) => gate.release()));
    await Promise.all(retainedPreparations.splice(0).map((prepared) => prepared.cleanup()));
    await runtime?.cleanup();
    runtime = undefined;
  });

  const createInput = (execution: PlannedExecution): PairedExecutionInput => ({
    approvedDisposableSourceRepository: execution.repository,
    taskId: 'paired-endpoint-task',
    category: execution.payload.category,
    issueSpec: execution.payload.issueSpec,
    targetFiles: execution.payload.targetFiles,
    testFiles: execution.payload.testFiles,
    fixtureFiles: [],
    runtimeProfile: 'PYTHON_PYTEST',
    modelConfig: execution.payload.modelConfig,
    buildOracleConfig: execution.payload.buildOracleConfig,
    functionalTestOracleConfig: execution.payload.functionalTestOracleConfig
  });

  const createDependencies = (
    execution: PlannedExecution,
    requests: PairedExecutionRequest[],
    prepare?: (source: Parameters<typeof preparePairedRepositories>[0]) => Promise<PreparedPairedRepositories>,
    endpoint?: (
      taskId: string,
      request: PairedExecutionRequest
    ) => Promise<{ readonly statusCode: number; readonly body: unknown }>
  ) => ({
    executeEndpoint: async (taskId: string, request: PairedExecutionRequest) => {
      requests.push(request);
      if (endpoint) return endpoint(taskId, request);
      const response = await fastify.inject({
        method: 'POST',
        url: `/api/tasks/${taskId}/execute`,
        payload: request
      });
      if (request.executionMode === 'BASELINE') {
        execution.remaining.push(repairPatch('null'), reviewerResponse, repairPatch());
      }
      return { statusCode: response.statusCode, body: response.json() };
    },
    readStoredRun: async (runId: string): Promise<StoredRunV5 | null> => {
      const run = await execution.storage.getRun(runId);
      return run?.schemaVersion === 5 ? run : null;
    },
    readAuthoritativePairing: async () =>
      (await execution.storage.getAggregatedMetrics()).authoritativePairing,
    ...(prepare === undefined ? {} : { prepareRepositories: prepare })
  });

  it('runs Baseline then Multi-Agent on equivalent copies and gates completion on V5 Analytics', async () => {
    runtime = await createPlannedExecution({ completions: [repairPatch()] });
    const sourceHead = (await runtime.git('rev-parse', 'HEAD')).stdout.trim();
    const requests: PairedExecutionRequest[] = [];
    let prepared: PreparedPairedRepositories | undefined;
    const result = await executeAuthoritativePair(
      createInput(runtime),
      createDependencies(runtime, requests, async (input) => {
        prepared = await preparePairedRepositories(input);
        return prepared;
      })
    );

    expect(result.status).toBe('COMPLETE');
    if (result.status !== 'COMPLETE') {
      throw new Error(JSON.stringify({
        status: result.status,
        failure: result.failure,
        completedRuns: result.completedRuns.map(({ mode, runId, artifact }) => ({
          mode,
          runId,
          reviewerInvocations: artifact.reviewerInvocations.length,
          fixtureId: artifact.experimentProfile.fixture.fixtureId,
          configFingerprint: artifact.experimentProfile.configFingerprint
        }))
      }));
    }
    expect(requests.map((request) => request.executionMode)).toEqual(['BASELINE', 'MULTI_AGENT']);
    expect(requests.map((request) => request.repoPath)).toEqual([
      prepared?.baseline.repositoryPath,
      prepared?.multiAgent.repositoryPath
    ]);
    expect(result.baseline.artifact.metadata.taskId)
      .toBe(result.multiAgent.artifact.metadata.taskId);
    expect(requests[0]?.plannedReplicationIdentity).toMatchObject({
      experimentId: result.identity.experimentId,
      replicateId: result.identity.replicateId,
      blockId: result.identity.blockId,
      treatmentOrder: 1
    });
    expect(requests[1]?.plannedReplicationIdentity).toEqual({
      ...result.identity,
      treatmentOrder: 2
    });
    expect(result.baseline.artifact.schemaVersion).toBe(5);
    expect(result.multiAgent.artifact.schemaVersion).toBe(5);
    expect(result.baseline.runId).not.toBe(result.multiAgent.runId);
    expect(result.baseline.artifact.fixtureSnapshot).toEqual(result.multiAgent.artifact.fixtureSnapshot);
    expect(result.baseline.artifact.experimentProfile.configFingerprint)
      .toBe(result.multiAgent.artifact.experimentProfile.configFingerprint);
    expect(result.baseline.artifact.session.initialHead).toBe(result.multiAgent.artifact.session.initialHead);
    expect(result.baseline.artifact.reviewerInvocations).toHaveLength(0);
    expect(result.multiAgent.artifact.reviewerInvocations.length).toBeGreaterThan(0);
    expect(result.authoritativePair.completeness).toBe('COMPLETE');
    expect(result.authoritativePair.comparability).toBe('COMPARABLE');
    expect(result.authoritativePair.comparable).toBe(true);
    expect(result.authoritativePair.members.map((member) => member.treatmentOrder)).toEqual([1, 2]);
    expect(result.cleanup.status).toBe('CLEANED');
    expect(prepared).toBeDefined();
    expect(await fs.stat(prepared!.baseline.repositoryPath).catch(() => undefined)).toBeUndefined();
    expect(await fs.stat(prepared!.multiAgent.repositoryPath).catch(() => undefined)).toBeUndefined();
    expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(sourceHead);
    expect((await runtime.git('status', '--porcelain')).stdout.trim()).toBe('');
  }, 180_000);

  it('keeps the first V5 artifact and never retries when the second treatment fails under quarantine', async () => {
    runtime = await createPlannedExecution({ completions: [repairPatch()] });
    const sourceHead = (await runtime.git('rev-parse', 'HEAD')).stdout.trim();
    const requests: PairedExecutionRequest[] = [];
    let prepared: PreparedPairedRepositories | undefined;
    let multiAgentCalls = 0;
    const result = await executeAuthoritativePair(
      createInput(runtime),
      createDependencies(
        runtime,
        requests,
        async (input) => {
          prepared = await preparePairedRepositories(input);
          retainedPreparations.push(prepared);
          return prepared;
        },
        async (taskId, request) => {
          if (request.executionMode === 'BASELINE') {
            const response = await fastify.inject({
              method: 'POST',
              url: `/api/tasks/${taskId}/execute`,
              payload: request
            });
            return { statusCode: response.statusCode, body: response.json() };
          }
          multiAgentCalls += 1;
          const gate = await acquireRepositoryGate(request.repoPath, 'EXECUTE');
          await gate.quarantine();
          quarantineGates.push(gate);
          return { statusCode: 503, body: { error: 'Rollback was not confirmed.' } };
        }
      )
    );

    expect(result.status).toBe('INCOMPLETE');
    if (result.status !== 'INCOMPLETE') throw new Error('Expected an incomplete pair.');
    expect(result.failure).toMatchObject({
      phase: 'MULTI_AGENT',
      treatment: 'MULTI_AGENT',
      statusCode: 503
    });
    expect(result.completedRuns).toHaveLength(1);
    expect(result.completedRuns[0]?.mode).toBe('BASELINE');
    expect(result.completedRuns[0]?.artifact.schemaVersion).toBe(5);
    expect(multiAgentCalls).toBe(1);
    expect(requests.map((request) => request.executionMode)).toEqual(['BASELINE', 'MULTI_AGENT']);
    expect(result.cleanup.status).toBe('RETAINED');
    expect(await fs.stat(prepared!.baseline.repositoryPath).then(() => true)).toBe(true);
    expect(await fs.stat(prepared!.multiAgent.repositoryPath).then(() => true)).toBe(true);
    expect((await runtime.storage.getAggregatedMetrics()).authoritativePairing?.ledger.completePairs).toBe(0);
    expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(sourceHead);
    expect((await runtime.git('status', '--porcelain')).stdout.trim()).toBe('');

    await quarantineGates.splice(0).at(0)?.release();
    await prepared!.cleanup();
    retainedPreparations.splice(retainedPreparations.indexOf(prepared!), 1);
    expect(await fs.stat(prepared!.baseline.repositoryPath).catch(() => undefined)).toBeUndefined();
    expect(await fs.stat(prepared!.multiAgent.repositoryPath).catch(() => undefined)).toBeUndefined();
  }, 180_000);
});
