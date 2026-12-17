import { afterAll, afterEach, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import {
  createPlannedExecution,
  fastify,
  repairPatch,
  reviewerResponse,
  type PlannedExecution
} from './helpers/PlannedV5Execution.js';

jest.setTimeout(360_000);

const allowlistEnvironmentKey = 'PAIRED_EXECUTION_APPROVED_REPOSITORIES';
const originalGetRun = TelemetryStorage.prototype.getRun;
const originalGetAggregatedMetrics = TelemetryStorage.prototype.getAggregatedMetrics;

const useExecutionStorageForRouteReads = (execution: PlannedExecution): void => {
  jest.spyOn(TelemetryStorage.prototype, 'getRun')
    .mockImplementation((runId) => originalGetRun.call(execution.storage, runId));
  jest.spyOn(TelemetryStorage.prototype, 'getAggregatedMetrics')
    .mockImplementation((filters, onReadError) =>
      originalGetAggregatedMetrics.call(execution.storage, filters, onReadError));
};

describe('paired execution route', () => {
  let execution: PlannedExecution | undefined;
  let previousAllowlist: string | undefined;

  beforeAll(async () => { await fastify.ready(); });
  beforeEach(() => {
    previousAllowlist = process.env[allowlistEnvironmentKey];
  });
  afterAll(async () => { await fastify.close(); });
  afterEach(async () => {
    if (previousAllowlist === undefined) delete process.env[allowlistEnvironmentKey];
    else process.env[allowlistEnvironmentKey] = previousAllowlist;
    previousAllowlist = undefined;
    await execution?.cleanup();
    execution = undefined;
  });

  const createRequest = (fixture: PlannedExecution) => ({
    sourceRepository: fixture.repository,
    taskId: 'paired-route-task',
    category: fixture.payload.category,
    issueSpec: fixture.payload.issueSpec,
    targetFiles: fixture.payload.targetFiles,
    testFiles: fixture.payload.testFiles,
    fixtureFiles: [],
    runtimeProfile: 'PYTHON_PYTEST',
    modelConfig: fixture.payload.modelConfig,
    buildOracleConfig: fixture.payload.buildOracleConfig,
    functionalTestOracleConfig: fixture.payload.functionalTestOracleConfig
  });

  const configureAllowlist = (path: string): void => {
    process.env[allowlistEnvironmentKey] = path;
  };

  it('authorizes an exact server-allowlisted source and runs both persisted treatments sequentially', async () => {
    execution = await createPlannedExecution({
      completions: [repairPatch(), repairPatch('null'), reviewerResponse, repairPatch()]
    });
    useExecutionStorageForRouteReads(execution);
    configureAllowlist(execution.repository);
    const sourceHead = (await execution.git('rev-parse', 'HEAD')).stdout.trim();

    const response = await fastify.inject({
      method: 'POST',
      url: '/api/tasks/paired-route-task/execute-paired',
      payload: createRequest(execution)
    });

    expect(response.statusCode).toBe(200);
    const result = response.json();
    expect(result).toMatchObject({
      pairStatus: 'COMPLETE',
      runIds: { baseline: expect.any(String), multiAgent: expect.any(String) },
      baseline: { outcome: { autonomousStatus: 'CONVERGED', finalizationStatus: 'NOT_FINALIZED' } },
      multiAgent: { outcome: { autonomousStatus: 'UNRESOLVED', finalizationStatus: 'NOT_FINALIZED' } },
      authoritativePair: {
        completeness: 'COMPLETE',
        comparability: 'COMPARABLE',
        comparable: true
      }
    });
    expect(result.runIds.baseline).not.toBe(result.runIds.multiAgent);
    expect(result.identity).toMatchObject({
      experimentId: expect.any(String),
      replicateId: expect.any(String),
      blockId: expect.any(String)
    });
    const [baseline, multiAgent] = await Promise.all([
      execution.storage.getRun(result.runIds.baseline),
      execution.storage.getRun(result.runIds.multiAgent)
    ]);
    expect(baseline).toMatchObject({
      schemaVersion: 5,
      metadata: { mode: 'BASELINE' },
      replication: { ...result.identity, treatmentOrder: 1 }
    });
    expect(multiAgent).toMatchObject({
      schemaVersion: 5,
      metadata: { mode: 'MULTI_AGENT' },
      replication: { ...result.identity, treatmentOrder: 2 }
    });
    expect((await execution.git('rev-parse', 'HEAD')).stdout.trim()).toBe(sourceHead);
    expect((await execution.git('status', '--porcelain')).stdout.trim()).toBe('');
  });

  it('rejects a source outside the server allowlist even when the client claims approval', async () => {
    execution = await createPlannedExecution();
    configureAllowlist(execution.root);

    const response = await fastify.inject({
      method: 'POST',
      url: '/api/tasks/paired-route-task/execute-paired',
      payload: { ...createRequest(execution), approved: true }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      error: 'The requested paired source repository is not approved.'
    });
    expect(execution.calls().every((count) => count === 0)).toBe(true);
  });

  it('rejects TypeScript/Jest as an experimental runtime before repository authorization or execution', async () => {
    execution = await createPlannedExecution();
    const response = await fastify.inject({
      method: 'POST',
      url: '/api/tasks/unsupported-runtime-task/execute-paired',
      payload: { ...createRequest(execution), runtimeProfile: 'TYPESCRIPT_JEST' }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'runtimeProfile must be PYTHON_PYTEST or JAVA_JUNIT.'
    });
    expect(execution.calls().every((count) => count === 0)).toBe(true);
  });

  it('returns an incomplete pair with first-treatment evidence when the second treatment fails', async () => {
    execution = await createPlannedExecution({
      completions: [repairPatch(), new Error('mocked second-treatment inference failure')]
    });
    useExecutionStorageForRouteReads(execution);
    configureAllowlist(execution.repository);

    const response = await fastify.inject({
      method: 'POST',
      url: '/api/tasks/paired-route-task/execute-paired',
      payload: createRequest(execution)
    });

    expect(response.statusCode).toBe(207);
    const result = response.json();
    expect(result).toMatchObject({
      pairStatus: 'INCOMPLETE',
      runIds: { baseline: expect.any(String) },
      baseline: { outcome: { finalizationStatus: 'NOT_FINALIZED' } },
      failure: { phase: 'MULTI_AGENT', treatment: 'MULTI_AGENT' }
    });
    expect(result.runIds.multiAgent).toEqual(expect.any(String));
    expect(result.multiAgent.outcome.autonomousStatus).toBe('INFRASTRUCTURE_ERROR');
    expect(result.failure.message).toContain('no observed reviewer invocation');
    expect(execution.coder).toHaveBeenCalledTimes(2);
    expect((await execution.storage.getRun(result.runIds.baseline))?.schemaVersion).toBe(5);
  });

  it('leaves the standalone execute endpoint available without paired allowlist configuration', async () => {
    execution = await createPlannedExecution({ completions: [repairPatch()] });
    delete process.env[allowlistEnvironmentKey];
    const response = await fastify.inject({
      method: 'POST',
      url: '/api/tasks/standalone-compatibility/execute',
      payload: execution.payload
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      taskId: 'standalone-compatibility',
      finalizationStatus: 'NOT_FINALIZED'
    });
  });
});
