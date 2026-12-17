import type { ExperimentCategory } from '../../../src/types/analytics.js';
import type { RuntimeSettings } from './runtimeSettings.js';
import { runtimeRequest } from './runtimeSettings.js';

export type PairedExecutionRequestBody = ReturnType<typeof runtimeRequest> & {
  readonly sourceRepository: string;
  readonly issueSpec: string;
  readonly targetFiles: readonly string[];
  readonly testFiles: readonly string[];
  readonly fixtureFiles: readonly string[];
  readonly category: ExperimentCategory;
};

export interface PairedRunOutcome {
  readonly runId: string | null;
  readonly status: string | null;
  readonly autonomousStatus: string | null;
  readonly finalizationStatus: string | null;
  readonly candidateVerified: boolean | null;
  readonly failureMessage: string | null;
}

export interface PairedCleanupEvidence {
  readonly status: 'CLEANED' | 'RETAINED';
  readonly error: string | null;
}

export interface PairedRepositoryPaths {
  readonly baseline: string | null;
  readonly multiAgent: string | null;
}

export interface PairedExecutionView {
  readonly status: 'COMPLETE' | 'INCOMPLETE' | 'FAILED';
  readonly backendStatus: string | null;
  readonly identity: {
    readonly experimentId: string;
    readonly replicateId: string;
    readonly blockId: string;
  } | null;
  readonly baseline: PairedRunOutcome | null;
  readonly multiAgent: PairedRunOutcome | null;
  readonly cleanup: PairedCleanupEvidence | null;
  readonly repositoryPaths: PairedRepositoryPaths | null;
  readonly failure: { readonly phase: string | null; readonly message: string } | null;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

const readIdentity = (value: unknown): PairedExecutionView['identity'] => {
  const identity = asRecord(value);
  const experimentId = asText(identity?.experimentId);
  const replicateId = asText(identity?.replicateId);
  const blockId = asText(identity?.blockId);
  return experimentId && replicateId && blockId
    ? { experimentId, replicateId, blockId }
    : null;
};

const readOutcome = (value: unknown): PairedRunOutcome | null => {
  const run = asRecord(value);
  if (run === null) return null;
  const outcome = asRecord(run.outcome);
  const failure = asRecord(outcome?.failure);
  return {
    runId: asText(run.runId),
    status: asText(outcome?.status),
    autonomousStatus: asText(outcome?.autonomousStatus),
    finalizationStatus: asText(outcome?.finalizationStatus),
    candidateVerified: typeof outcome?.candidateVerified === 'boolean' ? outcome.candidateVerified : null,
    failureMessage: asText(failure?.message)
  };
};

const readFailure = (value: unknown): PairedExecutionView['failure'] => {
  const failure = asRecord(value);
  const message = asText(failure?.message);
  return message === null
    ? null
    : { phase: asText(failure?.phase), message };
};

const readCleanup = (value: unknown): PairedExecutionView['cleanup'] => {
  const cleanup = asRecord(value);
  const status = asText(cleanup?.status);
  if (status !== 'CLEANED' && status !== 'RETAINED') return null;
  return { status, error: asText(cleanup?.error) };
};

const readRepositoryPaths = (value: unknown): PairedExecutionView['repositoryPaths'] => {
  const paths = asRecord(value);
  if (paths === null) return null;
  const baseline = asText(paths.baseline);
  const multiAgent = asText(paths.multiAgent);
  return baseline === null && multiAgent === null
    ? null
    : { baseline, multiAgent };
};

const failedResult = (message: string): PairedExecutionView => ({
  status: 'FAILED',
  backendStatus: null,
  identity: null,
  baseline: null,
  multiAgent: null,
  cleanup: null,
  repositoryPaths: null,
  failure: { phase: null, message }
});

export function createPairedExecutionRequest(
  sourceRepository: string,
  issueSpec: string,
  targetFiles: readonly string[],
  testFiles: readonly string[],
  category: ExperimentCategory,
  settings: RuntimeSettings
): PairedExecutionRequestBody {
  return {
    sourceRepository,
    issueSpec,
    targetFiles: [...targetFiles],
    testFiles: [...testFiles],
    fixtureFiles: [],
    category,
    ...runtimeRequest(settings, targetFiles, testFiles)
  };
}

export async function requestPairedExecution(
  url: string,
  requestBody: PairedExecutionRequestBody,
  fetcher: typeof fetch = globalThis.fetch
): Promise<PairedExecutionView> {
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody)
    });
  } catch (error: unknown) {
    return failedResult(error instanceof Error ? error.message : String(error));
  }

  let responseBody: unknown;
  try {
    responseBody = await response.json() as unknown;
  } catch {
    return failedResult(`Paired execution returned an unreadable HTTP ${response.status} response.`);
  }

  const body = asRecord(responseBody);
  if (body === null) {
    return failedResult(`Paired execution returned an invalid HTTP ${response.status} response.`);
  }

  const backendStatus = asText(body.pairStatus);
  const identity = readIdentity(body.identity);
  const baseline = readOutcome(body.baseline);
  const multiAgent = readOutcome(body.multiAgent);
  const cleanup = readCleanup(body.cleanup);
  const repositoryPaths = readRepositoryPaths(body.repositoryPaths);
  const failure = readFailure(body.failure);
  const responseError = asText(body.error);

  if (backendStatus === 'COMPLETE' && response.ok) {
    if (identity === null || baseline === null || baseline.runId === null ||
      multiAgent === null || multiAgent.runId === null) {
      return failedResult('The completed paired response is missing its identity or one of its run IDs.');
    }
    return {
      status: 'COMPLETE',
      backendStatus,
      identity,
      baseline,
      multiAgent,
      cleanup,
      repositoryPaths,
      failure
    };
  }

  if (backendStatus === 'INCOMPLETE') {
    return {
      status: 'INCOMPLETE',
      backendStatus,
      identity,
      baseline,
      multiAgent,
      cleanup,
      repositoryPaths,
      failure
    };
  }

  if (backendStatus === 'NON_COMPARABLE') {
    return {
      status: 'INCOMPLETE',
      backendStatus,
      identity,
      baseline,
      multiAgent,
      cleanup,
      repositoryPaths,
      failure: failure ?? { phase: 'ANALYTICS', message: 'Analytics marked the pair non-comparable.' }
    };
  }

  return failedResult(
    responseError ?? failure?.message ?? `Paired execution failed with HTTP ${response.status}.`
  );
}
