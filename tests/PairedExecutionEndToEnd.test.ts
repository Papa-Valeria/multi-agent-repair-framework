import { afterAll, afterEach, beforeAll, expect, it, jest } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PairedExecutionConfirmation, PairedExecutionPanel } from '../client/src/components/PairedExecutionPanel.js';
import {
  requestPairedExecution,
  type PairedExecutionRequestBody
} from '../client/src/utils/pairedExecution.js';
import { createPlannedExecution, fastify, repairPatch, reviewerResponse, type PlannedExecution } from './helpers/PlannedV5Execution.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';

jest.setTimeout(240_000);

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

const findConfirmButton = (
  node: React.ReactNode
): React.ReactElement<{
  readonly children?: React.ReactNode;
  readonly disabled?: boolean;
  readonly onClick?: () => void;
}> | null => {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement(child)) continue;
    const element = child as React.ReactElement<{
      readonly children?: React.ReactNode;
      readonly disabled?: boolean;
      readonly onClick?: () => void;
    }>;
    if (element.type === 'button' && element.props.children === 'Confirm and run paired comparison') {
      return element;
    }
    const nested = findConfirmButton(element.props.children);
    if (nested !== null) return nested;
  }
  return null;
};

describe('Workbench confirmation to paired backend integration', () => {
  let execution: PlannedExecution | undefined;
  let previousAllowlist: string | undefined;

  beforeAll(async () => { await fastify.ready(); });
  afterAll(async () => { await fastify.close(); });
  afterEach(async () => {
    if (previousAllowlist === undefined) delete process.env[allowlistEnvironmentKey];
    else process.env[allowlistEnvironmentKey] = previousAllowlist;
    previousAllowlist = undefined;
    await execution?.cleanup();
    execution = undefined;
  });

  it('runs the confirmed client request through the paired route and verifies persisted Analytics evidence', async () => {
    execution = await createPlannedExecution({
      completions: [repairPatch(), repairPatch('null'), reviewerResponse, repairPatch()]
    });
    useExecutionStorageForRouteReads(execution);
    previousAllowlist = process.env[allowlistEnvironmentKey];
    process.env[allowlistEnvironmentKey] = execution.repository;
    const initialHead = (await execution.git('rev-parse', 'HEAD')).stdout.trim();

    const request: PairedExecutionRequestBody = {
      sourceRepository: execution.repository,
      issueSpec: execution.payload.issueSpec,
      targetFiles: execution.payload.targetFiles,
      testFiles: execution.payload.testFiles,
      fixtureFiles: [],
      category: execution.payload.category,
      runtimeProfile: 'PYTHON_PYTEST',
      modelConfig: execution.payload.modelConfig,
      buildOracleConfig: { ...execution.payload.buildOracleConfig, cwd: '.' },
      functionalTestOracleConfig: execution.payload.functionalTestOracleConfig
    };

    const inProcessBackendFetch: typeof fetch = async (input, init) => {
      if (init?.method !== 'POST' || typeof init.body !== 'string') {
        throw new Error('The paired client adapter sent an unexpected request.');
      }
      const requestUrl = new URL(input.toString());
      const response = await fastify.inject({
        method: 'POST',
        url: requestUrl.pathname,
        headers: { 'Content-Type': 'application/json' },
        payload: init.body
      });
      return new Response(response.body, {
        status: response.statusCode,
        headers: { 'Content-Type': 'application/json' }
      });
    };

    let acknowledged = false;
    let pairedResult: Promise<Awaited<ReturnType<typeof requestPairedExecution>>> | undefined;
    const executeFromWorkbench = jest.fn<() => void>(() => {
      pairedResult = requestPairedExecution(
        'http://workbench.test/api/tasks/paired-e2e-task/execute-paired',
        request,
        inProcessBackendFetch
      );
    });
    const makeConfirmation = () => PairedExecutionConfirmation({
      taskId: 'paired-e2e-task',
      request,
      acknowledged,
      running: false,
      onAcknowledgedChange: (value) => { acknowledged = value; },
      onCancel: jest.fn<() => void>(),
      onConfirm: executeFromWorkbench
    });

    const unconfirmedButton = findConfirmButton(makeConfirmation());
    expect(unconfirmedButton?.props.disabled).toBe(true);
    unconfirmedButton?.props.onClick?.();
    expect(executeFromWorkbench).not.toHaveBeenCalled();

    const initialMarkup = renderToStaticMarkup(makeConfirmation());
    expect(initialMarkup).toContain('role="dialog"');
    expect(initialMarkup).toContain('explicitly authorized disposable source repository');
    expect(initialMarkup).toContain('Baseline:</strong> Coder only');
    expect(initialMarkup).toContain('Multi-Agent:</strong> Coder + Reviewer + Self-Refinement');

    acknowledged = true;
    const confirmedButton = findConfirmButton(makeConfirmation());
    expect(confirmedButton?.props.disabled).toBe(false);
    confirmedButton?.props.onClick?.();
    expect(executeFromWorkbench).toHaveBeenCalledTimes(1);
    expect(pairedResult).toBeDefined();
    const view = await pairedResult!;

    expect(view).toMatchObject({
      status: 'COMPLETE',
      identity: {
        experimentId: expect.any(String),
        replicateId: expect.any(String),
        blockId: expect.any(String)
      },
      baseline: { runId: expect.any(String), autonomousStatus: 'CONVERGED' },
      multiAgent: { runId: expect.any(String), autonomousStatus: 'UNRESOLVED' }
    });
    const baseline = await execution.storage.getRun(view.baseline!.runId!);
    const multiAgent = await execution.storage.getRun(view.multiAgent!.runId!);
    expect(baseline?.schemaVersion).toBe(5);
    expect(multiAgent?.schemaVersion).toBe(5);
    if (baseline?.schemaVersion !== 5 || multiAgent?.schemaVersion !== 5) {
      throw new Error('The paired route did not persist both V5 artifacts.');
    }
    expect(execution.inputs.map(({ context }) => context.mode)).toEqual(['BASELINE', 'MULTI_AGENT']);
    expect(baseline.replication).toEqual({ ...view.identity, treatmentOrder: 1 });
    expect(multiAgent.replication).toEqual({ ...view.identity, treatmentOrder: 2 });
    expect(baseline.metadata.runId).not.toBe(multiAgent.metadata.runId);
    expect(baseline.fixtureSnapshot).toEqual(multiAgent.fixtureSnapshot);
    expect(baseline.session.initialHead).toBe(initialHead);
    expect(multiAgent.session.initialHead).toBe(initialHead);
    expect(baseline.coderInvocations.length).toBeGreaterThan(0);
    expect(baseline.reviewerInvocations).toHaveLength(0);
    expect(multiAgent.coderInvocations.length).toBeGreaterThan(0);
    expect(multiAgent.reviewerInvocations.length).toBeGreaterThan(0);
    expect(baseline.experimentProfile.limits.semanticIterationTarget).toBe(1);
    expect(multiAgent.experimentProfile.limits.semanticIterationTarget).toBe(2);
    expect(view.baseline?.autonomousStatus).toBe(baseline.session.autonomousStatus);
    expect(view.multiAgent?.autonomousStatus).toBe(multiAgent.session.autonomousStatus);

    const report = (await execution.storage.getAggregatedMetrics()).authoritativePairing;
    const pair = report?.pairs.find((candidate) =>
      candidate.experimentId === view.identity?.experimentId &&
      candidate.replicateId === view.identity?.replicateId &&
      candidate.blockId === view.identity?.blockId
    );
    expect(pair).toMatchObject({
      completeness: 'COMPLETE',
      comparability: 'COMPARABLE',
      comparable: true
    });
    expect(pair?.members.map((member) => member.treatmentOrder)).toEqual([1, 2]);

    const panel = renderToStaticMarkup(React.createElement(PairedExecutionPanel, {
      result: view,
      running: false,
      loadingRunId: null,
      onOpenRun: jest.fn<(runId: string) => void>()
    }));
    expect(panel).toContain('data-pair-status="COMPLETE"');
    expect(panel).toContain('UNRESOLVED');
    expect(panel).toContain('COMPLETE');
    expect(panel).toContain(view.baseline!.runId!);
    expect(panel).toContain(view.multiAgent!.runId!);
    expect((await execution.git('rev-parse', 'HEAD')).stdout.trim()).toBe(initialHead);
    expect((await execution.git('status', '--porcelain')).stdout.trim()).toBe('');
  });
});
