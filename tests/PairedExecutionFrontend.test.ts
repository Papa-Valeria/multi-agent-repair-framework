import { expect, it, jest } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFile } from 'node:fs/promises';
import {
  PairedExecutionConfirmation,
  PairedExecutionPanel
} from '../client/src/components/PairedExecutionPanel.js';
import {
  createPairedExecutionRequest,
  requestPairedExecution
} from '../client/src/utils/pairedExecution.js';
import { DEFAULT_SETTINGS } from '../client/src/utils/runtimeSettings.js';

const requestBody = createPairedExecutionRequest(
  'C:\\disposable\\authorized-repo',
  'Fix the target behavior.',
  ['src/target.py'],
  ['tests/test_target.py'],
  'REPAIR',
  DEFAULT_SETTINGS
);

const completeBody = {
  pairStatus: 'COMPLETE',
  identity: { experimentId: 'exp-1', replicateId: 'rep-1', blockId: 'block-1' },
  runIds: { baseline: 'run-b', multiAgent: 'run-m' },
  baseline: {
    runId: 'run-b',
    outcome: { status: 'CONVERGED', autonomousStatus: 'CONVERGED', finalizationStatus: 'NOT_FINALIZED' }
  },
  multiAgent: {
    runId: 'run-m',
    outcome: { status: 'UNRESOLVED', autonomousStatus: 'UNRESOLVED', finalizationStatus: 'NOT_FINALIZED' }
  }
};

it('sends the existing configuration to the paired endpoint and keeps pair completion separate from convergence', async () => {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify(completeBody),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  ));

  const result = await requestPairedExecution(
    'http://localhost:3000/api/tasks/ui-task/execute-paired',
    requestBody,
    fetcher
  );

  expect(result).toMatchObject({
    status: 'COMPLETE',
    identity: { experimentId: 'exp-1', replicateId: 'rep-1', blockId: 'block-1' },
    baseline: { runId: 'run-b', autonomousStatus: 'CONVERGED' },
    multiAgent: { runId: 'run-m', autonomousStatus: 'UNRESOLVED' }
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0] ?? [];
  expect(url).toBe('http://localhost:3000/api/tasks/ui-task/execute-paired');
  const sent = JSON.parse(String(options?.body)) as Record<string, unknown>;
  expect(sent).toMatchObject({
    sourceRepository: requestBody.sourceRepository,
    category: 'REPAIR',
    issueSpec: requestBody.issueSpec,
    targetFiles: ['src/target.py'],
    testFiles: ['tests/test_target.py'],
    runtimeProfile: 'PYTHON_PYTEST',
    modelConfig: { modelIdentifier: DEFAULT_SETTINGS.modelIdentifier, seed: DEFAULT_SETTINGS.seed }
  });
  expect(sent).not.toHaveProperty('approved');
});

it('shows INCOMPLETE and retains the successful treatment when the other run failed', async () => {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({
      pairStatus: 'INCOMPLETE',
      identity: completeBody.identity,
      runIds: { baseline: 'run-b', multiAgent: null },
      baseline: completeBody.baseline,
      multiAgent: null,
      failure: { phase: 'MULTI_AGENT', treatment: 'MULTI_AGENT', message: 'Reviewer evidence missing.' }
    }),
    { status: 207, headers: { 'Content-Type': 'application/json' } }
  ));

  const result = await requestPairedExecution('/api/tasks/ui-task/execute-paired', requestBody, fetcher);

  expect(result).toMatchObject({
    status: 'INCOMPLETE',
    baseline: { runId: 'run-b', autonomousStatus: 'CONVERGED' },
    multiAgent: null,
    failure: { phase: 'MULTI_AGENT', message: 'Reviewer evidence missing.' }
  });
});

it('preserves COMPLETE status while showing retained disposable-copy paths', async () => {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({
      ...completeBody,
      cleanup: { status: 'RETAINED' },
      repositoryPaths: {
        baseline: 'C:\\temp\\paired\\baseline',
        multiAgent: 'C:\\temp\\paired\\multi-agent'
      }
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  ));

  const result = await requestPairedExecution('/api/tasks/ui-task/execute-paired', requestBody, fetcher);

  expect(result).toMatchObject({
    status: 'COMPLETE',
    cleanup: { status: 'RETAINED', error: null },
    repositoryPaths: {
      baseline: 'C:\\temp\\paired\\baseline',
      multiAgent: 'C:\\temp\\paired\\multi-agent'
    }
  });
  const markup = renderToStaticMarkup(React.createElement(PairedExecutionPanel, {
    result, running: false, loadingRunId: null, onOpenRun: jest.fn<(runId: string) => void>()
  }));
  expect(markup).toContain('data-pair-status="COMPLETE"');
  expect(markup).toContain('Cleanup status');
  expect(markup).toContain('C:\\temp\\paired\\baseline');
  expect(markup).toContain('C:\\temp\\paired\\multi-agent');
  expect(markup).toContain('Cleanup status is separate from pair status');
});

it('displays cleanup failures without changing pair status', async () => {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({
      ...completeBody,
      cleanup: { status: 'RETAINED', error: 'Could not remove the disposable copies.' },
      repositoryPaths: { baseline: 'C:\\temp\\paired\\baseline', multiAgent: 'C:\\temp\\paired\\multi-agent' }
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  ));

  const result = await requestPairedExecution('/api/tasks/ui-task/execute-paired', requestBody, fetcher);
  const markup = renderToStaticMarkup(React.createElement(PairedExecutionPanel, {
    result, running: false, loadingRunId: null, onOpenRun: jest.fn<(runId: string) => void>()
  }));

  expect(result.status).toBe('COMPLETE');
  expect(markup).toContain('Could not remove the disposable copies.');
  expect(markup).toContain('data-pair-status="COMPLETE"');
});

it('preserves HTTP 409 INCOMPLETE status and failure phase', async () => {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({
      pairStatus: 'INCOMPLETE',
      failure: { phase: 'PREPARATION', message: 'The second repository copy could not be prepared.' }
    }),
    { status: 409, headers: { 'Content-Type': 'application/json' } }
  ));

  const result = await requestPairedExecution('/api/tasks/ui-task/execute-paired', requestBody, fetcher);

  expect(result).toMatchObject({
    status: 'INCOMPLETE',
    backendStatus: 'INCOMPLETE',
    failure: {
      phase: 'PREPARATION',
      message: 'The second repository copy could not be prepared.'
    }
  });
});

it('shows FAILED for backend rejection of an unauthorized repository', async () => {
  const fetcher = jest.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({ error: 'The requested paired source repository is not approved.' }),
    { status: 403, headers: { 'Content-Type': 'application/json' } }
  ));

  const result = await requestPairedExecution('/api/tasks/ui-task/execute-paired', requestBody, fetcher);

  expect(result.status).toBe('FAILED');
  expect(result.failure?.message).toContain('not approved');
});

const findElement = (
  node: React.ReactNode,
  predicate: (element: React.ReactElement<{ readonly children?: React.ReactNode }>) => boolean
): React.ReactElement<{ readonly children?: React.ReactNode }> | null => {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement(child)) continue;
    const element = child as React.ReactElement<{ readonly children?: React.ReactNode }>;
    if (predicate(element)) return element;
    const nested = findElement(element.props.children, predicate);
    if (nested !== null) return nested;
  }
  return null;
};

it('does not execute from the confirmation dialog until disposable-source acknowledgement', () => {
  const onConfirm = jest.fn<() => void>();
  const renderConfirmation = (acknowledged: boolean) => PairedExecutionConfirmation({
    taskId: 'ui-task',
    request: requestBody,
    acknowledged,
    running: false,
    onAcknowledgedChange: jest.fn<(value: boolean) => void>(),
    onCancel: jest.fn<() => void>(),
    onConfirm
  });
  const findConfirmButton = (tree: React.ReactNode) =>
    findElement(tree, (element) =>
      element.type === 'button' && element.props.children === 'Confirm and run paired comparison'
    );

  const unconfirmed = findConfirmButton(renderConfirmation(false));
  expect(unconfirmed?.props).toMatchObject({ disabled: true });
  (unconfirmed?.props as { readonly onClick?: () => void }).onClick?.();
  expect(onConfirm).not.toHaveBeenCalled();

  const confirmed = findConfirmButton(renderConfirmation(true));
  expect(confirmed?.props).toMatchObject({ disabled: false });
  (confirmed?.props as { readonly onClick?: () => void }).onClick?.();
  expect(onConfirm).toHaveBeenCalledTimes(1);

  const markup = renderToStaticMarkup(renderConfirmation(false));
  expect(markup).toContain('role="dialog"');
  expect(markup).toContain('explicitly authorized disposable source repository');
  expect(markup).toContain('Baseline:</strong> Coder only');
  expect(markup).toContain('Multi-Agent:</strong> Coder + Reviewer + Self-Refinement');
});

it.each(['COMPLETE', 'INCOMPLETE', 'FAILED'] as const)('renders pair status %s separately from treatment outcomes', (status) => {
  const result = {
    status,
    backendStatus: status,
    identity: completeBody.identity,
    baseline: {
      runId: 'run-b',
      status: 'CONVERGED',
      autonomousStatus: 'CONVERGED',
      finalizationStatus: 'NOT_FINALIZED',
      candidateVerified: true,
      failureMessage: null
    },
    multiAgent: {
      runId: 'run-m',
      status: 'UNRESOLVED',
      autonomousStatus: 'UNRESOLVED',
      finalizationStatus: 'NOT_FINALIZED',
      candidateVerified: false,
      failureMessage: null
    },
    cleanup: null,
    repositoryPaths: null,
    failure: null
  } as const;
  const markup = renderToStaticMarkup(React.createElement(PairedExecutionPanel, {
    result, running: false, loadingRunId: null, onOpenRun: jest.fn<(runId: string) => void>()
  }));
  expect(markup).toContain(`data-pair-status="${status}"`);
  expect(markup).toContain('run-b');
  expect(markup).toContain('run-m');
  expect(markup).toContain('exp-1');
  expect(markup).toContain('Pair status describes whether comparable runs were recorded');
  expect(markup).toContain('Open Baseline V5 artifact');
  expect(markup).toContain('Open Multi-Agent V5 artifact');
});

it('clears stale paired results in the shared configuration reset', async () => {
  const appSource = await readFile(new URL('../client/src/App.tsx', import.meta.url), 'utf8');
  const resetStart = appSource.indexOf('const resetExecutionState = (): void => {');
  const resetEnd = appSource.indexOf('\n  };', resetStart);

  expect(resetStart).toBeGreaterThanOrEqual(0);
  expect(resetEnd).toBeGreaterThan(resetStart);
  expect(appSource.slice(resetStart, resetEnd)).toContain('setPairedResult(null)');
});

it('stacks treatment results and confirmation actions on narrow layouts', async () => {
  const styles = await readFile(new URL('../client/src/workbench.css', import.meta.url), 'utf8');
  const narrowStyles = styles.slice(styles.indexOf('@media (max-width: 600px)'));
  expect(narrowStyles).toContain('.paired-treatment-grid { grid-template-columns: minmax(0, 1fr); }');
  expect(narrowStyles).toContain('.paired-confirmation-actions { flex-direction: column-reverse; }');
});
