import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AuthoritativePairingReport } from '../analytics/PairedAnalytics.js';
import {
  preparePairedRepositories,
  type PairedRepositoryPreparationInput,
  type PreparedPairedRepositories
} from './PairedRepositoryPreparation.js';
import { createSingleTreatmentExecutionPlan } from './ReplicationExecutionPlan.js';
import type { BuildOracleConfig } from '../inference/BuildOracleConfig.js';
import { buildOracleConfigSchema, functionalTestOracleConfigSchema } from '../inference/BuildOracleConfig.js';
import { modelSessionConfigSchema, type ModelSessionConfig } from '../inference/ModelSessionConfig.js';
import type { ExperimentalRuntimeProfile } from '../inference/RuntimeProfile.js';
import { experimentalRuntimeProfileSchema } from '../inference/RuntimeProfile.js';
import type { StoredRunV5 } from '../types/experimentV5.js';
import type { ExperimentCategory, ExperimentMode } from '../types/analytics.js';
import type { FunctionalTestOracleConfig } from '../types/domain.js';

export interface PairedExecutionInput {
  readonly approvedDisposableSourceRepository: string;
  readonly taskId: string;
  readonly category: ExperimentCategory;
  readonly issueSpec: string;
  readonly targetFiles: readonly string[];
  readonly testFiles: readonly string[];
  readonly fixtureFiles: readonly string[];
  readonly runtimeProfile?: ExperimentalRuntimeProfile;
  readonly modelConfig?: ModelSessionConfig;
  readonly buildOracleConfig?: BuildOracleConfig;
  readonly functionalTestOracleConfig?: FunctionalTestOracleConfig;
}

export interface PairedExecutionRequest {
  readonly repoPath: string;
  readonly issueSpec: string;
  readonly targetFiles: readonly string[];
  readonly testFiles: readonly string[];
  readonly category: ExperimentCategory;
  readonly runtimeProfile: ExperimentalRuntimeProfile;
  readonly executionMode: ExperimentMode;
  readonly plannedReplicationIdentity: {
    readonly experimentId: string;
    readonly replicateId: string;
    readonly blockId: string;
    readonly treatmentOrder: number;
  };
  readonly experimentLimits: {
    readonly maxIterations: 1 | 2;
    readonly maxTechnicalAttempts: 1;
  };
  readonly modelConfig?: ModelSessionConfig;
  readonly buildOracleConfig?: BuildOracleConfig;
  readonly functionalTestOracleConfig?: FunctionalTestOracleConfig;
}

export interface PairedExecutionDependencies {
  readonly executeEndpoint: (
    taskId: string,
    request: PairedExecutionRequest
  ) => Promise<{ readonly statusCode: number; readonly body: unknown }>;
  readonly readStoredRun: (runId: string) => Promise<StoredRunV5 | null>;
  readonly readAuthoritativePairing: () => Promise<AuthoritativePairingReport | undefined>;
  readonly prepareRepositories?: (
    input: PairedRepositoryPreparationInput
  ) => Promise<PreparedPairedRepositories>;
}

export interface PairedTreatmentEvidence {
  readonly mode: ExperimentMode;
  readonly runId: string;
  readonly artifact: StoredRunV5;
}

export interface PairedExecutionFailure {
  readonly phase: 'BASELINE' | 'MULTI_AGENT' | 'PAIR_VALIDATION' | 'ANALYTICS';
  readonly treatment?: ExperimentMode;
  readonly statusCode?: number;
  readonly message: string;
}

export type PairedExecutionResult =
  | {
    readonly status: 'COMPLETE';
    readonly identity: {
      readonly experimentId: string;
      readonly replicateId: string;
      readonly blockId: string;
    };
    readonly baseline: PairedTreatmentEvidence;
    readonly multiAgent: PairedTreatmentEvidence;
    readonly authoritativePair: AuthoritativePairingReport['pairs'][number];
    readonly cleanup: { readonly status: 'CLEANED' | 'RETAINED'; readonly error?: string };
  }
  | {
    readonly status: 'INCOMPLETE' | 'NON_COMPARABLE';
    readonly identity: {
      readonly experimentId: string;
      readonly replicateId: string;
      readonly blockId: string;
    };
    readonly completedRuns: readonly PairedTreatmentEvidence[];
    readonly failure: PairedExecutionFailure;
    readonly repositoryPaths: {
      readonly baseline: string;
      readonly multiAgent: string;
    };
    readonly cleanup: { readonly status: 'CLEANED' | 'RETAINED'; readonly error?: string };
    readonly authoritativePair?: AuthoritativePairingReport['pairs'][number];
  };

class PairedStageError extends Error {
  constructor(
    readonly phase: PairedExecutionFailure['phase'],
    message: string,
    readonly treatment?: ExperimentMode,
    readonly statusCode?: number
  ) {
    super(message);
  }
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const createSharedIds = (): PairedExecutionResult['identity'] => {
  const ids = new Set<string>();
  const createId = (): string => {
    let id = randomUUID();
    while (ids.has(id)) id = randomUUID();
    ids.add(id);
    return id;
  };
  return Object.freeze({
    experimentId: createId(),
    replicateId: createId(),
    blockId: createId()
  });
};

const readSession = (body: unknown): {
  readonly runId: string;
  readonly failureCategory?: string;
  readonly rollbackStatus?: string;
} => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('Execution endpoint did not return a session object.');
  }
  const session = body as {
    readonly runId?: unknown;
    readonly failure?: { readonly category?: unknown };
    readonly rollbackResult?: { readonly status?: unknown };
  };
  if (typeof session.runId !== 'string' || session.runId.trim().length === 0) {
    throw new Error('Execution endpoint returned no persisted runId.');
  }
  return {
    runId: session.runId,
    ...(typeof session.failure?.category === 'string'
      ? { failureCategory: session.failure.category } : {}),
    ...(typeof session.rollbackResult?.status === 'string'
      ? { rollbackStatus: session.rollbackResult.status } : {})
  };
};

const validateRunArtifact = (
  evidence: PairedTreatmentEvidence,
  input: PairedExecutionInput,
  prepared: PreparedPairedRepositories,
  identity: PairedExecutionResult['identity']
): void => {
  const { artifact, mode, runId } = evidence;
  const expectedIdentity = createSingleTreatmentExecutionPlan(mode, {
    ...identity,
    treatmentOrder: mode === 'BASELINE' ? 1 : 2
  }).replication;
  if (
    !isDeepStrictEqual(artifact.replication, expectedIdentity) ||
    artifact.metadata.runId !== runId ||
    artifact.session.runId !== runId ||
    artifact.metadata.mode !== mode ||
    artifact.metadata.taskId !== input.taskId ||
    artifact.session.taskId !== input.taskId ||
    artifact.metadata.category !== input.category ||
    artifact.session.category !== input.category ||
    artifact.session.initialHead !== prepared.snapshot.initialHead ||
    artifact.experimentProfile.fixture.fixtureId !== prepared.snapshot.fixtureIdentity
  ) {
    throw new Error(`${mode} V5 artifact does not match the paired task and initial snapshot.`);
  }
  if (mode === 'BASELINE' && artifact.reviewerInvocations.length !== 0) {
    throw new Error('BASELINE artifact unexpectedly contains reviewer invocations.');
  }
  if (mode === 'MULTI_AGENT' && artifact.reviewerInvocations.length === 0) {
    throw new Error('MULTI_AGENT artifact has no observed reviewer invocation.');
  }
  if (artifact.coderInvocations.length === 0) {
    throw new Error(`${mode} artifact has no observed coder invocation.`);
  }
}

const validatePairArtifacts = (
  baseline: PairedTreatmentEvidence,
  multiAgent: PairedTreatmentEvidence,
  identity: PairedExecutionResult['identity']
): void => {
  const b = baseline.artifact;
  const m = multiAgent.artifact;
  if (
    baseline.runId === multiAgent.runId ||
    b.replication.experimentId !== identity.experimentId ||
    m.replication.experimentId !== identity.experimentId ||
    b.replication.replicateId !== identity.replicateId ||
    m.replication.replicateId !== identity.replicateId ||
    b.replication.blockId !== identity.blockId ||
    m.replication.blockId !== identity.blockId ||
    b.replication.treatmentOrder !== 1 ||
    m.replication.treatmentOrder !== 2 ||
    !isDeepStrictEqual(b.fixtureSnapshot, m.fixtureSnapshot) ||
    !isDeepStrictEqual(b.experimentProfile.modelConfig, m.experimentProfile.modelConfig) ||
    !isDeepStrictEqual(b.experimentProfile.runtimeIdentity, m.experimentProfile.runtimeIdentity) ||
    b.experimentProfile.configFingerprint !== m.experimentProfile.configFingerprint ||
    !isDeepStrictEqual(
      b.experimentProfile.configFingerprintPayload,
      m.experimentProfile.configFingerprintPayload
    )
  ) {
    throw new Error('Paired V5 artifacts do not share comparable snapshot, runtime, configuration, and identity.');
  }
}

const findPair = (
  report: AuthoritativePairingReport,
  identity: PairedExecutionResult['identity']
): AuthoritativePairingReport['pairs'][number] | undefined => {
  const matches = report.pairs.filter((pair) =>
    pair.experimentId === identity.experimentId &&
    pair.replicateId === identity.replicateId &&
    pair.blockId === identity.blockId
  );
  return matches.length === 1 ? matches[0] : undefined;
};

const createRequest = (
  input: PairedExecutionInput,
  repositoryPath: string,
  mode: ExperimentMode,
  identity: PairedExecutionResult['identity']
): PairedExecutionRequest => Object.freeze({
  repoPath: repositoryPath,
  issueSpec: input.issueSpec,
  targetFiles: Object.freeze([...input.targetFiles]),
  testFiles: Object.freeze([...input.testFiles]),
  category: input.category,
  runtimeProfile: input.runtimeProfile ?? 'PYTHON_PYTEST',
  executionMode: mode,
  plannedReplicationIdentity: createSingleTreatmentExecutionPlan(mode, {
    ...identity,
    treatmentOrder: mode === 'BASELINE' ? 1 : 2
  }).replication,
  experimentLimits: Object.freeze({
    maxIterations: mode === 'BASELINE' ? 1 : 2,
    maxTechnicalAttempts: 1
  }),
  ...(input.modelConfig === undefined ? {} : {
    modelConfig: Object.freeze({ ...input.modelConfig })
  }),
  ...(input.buildOracleConfig === undefined ? {} : {
    buildOracleConfig: Object.freeze({
      ...input.buildOracleConfig,
      args: Object.freeze([...input.buildOracleConfig.args]),
      envAllowList: Object.freeze([...input.buildOracleConfig.envAllowList])
    })
  }),
  ...(input.functionalTestOracleConfig === undefined ? {} : {
    functionalTestOracleConfig: Object.freeze({
      ...input.functionalTestOracleConfig,
      args: Object.freeze([...input.functionalTestOracleConfig.args]),
      oracleFiles: Object.freeze([...input.functionalTestOracleConfig.oracleFiles]),
      envAllowList: Object.freeze([...input.functionalTestOracleConfig.envAllowList]),
      expectedExitPolicy: Object.freeze({
        passExitCodes: Object.freeze([...input.functionalTestOracleConfig.expectedExitPolicy.passExitCodes]),
        failExitCodes: Object.freeze([...input.functionalTestOracleConfig.expectedExitPolicy.failExitCodes]),
        executionErrorExitCodes: Object.freeze([
          ...input.functionalTestOracleConfig.expectedExitPolicy.executionErrorExitCodes
        ])
      })
    })
  })
});

const validateInput = (input: PairedExecutionInput): void => {
  if (
    typeof input.approvedDisposableSourceRepository !== 'string' ||
    input.approvedDisposableSourceRepository.trim().length === 0 ||
    typeof input.taskId !== 'string' ||
    input.taskId.trim().length === 0 ||
    typeof input.issueSpec !== 'string' ||
    input.issueSpec.trim().length === 0
  ) {
    throw new TypeError('An approved disposable source, task ID, and issue specification are required.');
  }
  const runtimeProfile = experimentalRuntimeProfileSchema.parse(input.runtimeProfile ?? 'PYTHON_PYTEST');
  if (input.modelConfig !== undefined) modelSessionConfigSchema.parse(input.modelConfig);
  if (runtimeProfile === 'PYTHON_PYTEST') {
    if (input.buildOracleConfig === undefined || input.functionalTestOracleConfig === undefined) {
      throw new TypeError('PYTHON_PYTEST paired execution requires explicit build and test oracle configurations.');
    }
    buildOracleConfigSchema.parse(input.buildOracleConfig);
    functionalTestOracleConfigSchema.parse(input.functionalTestOracleConfig);
  } else if (input.buildOracleConfig !== undefined || input.functionalTestOracleConfig !== undefined) {
    throw new TypeError(`${runtimeProfile} derives its oracle configurations; explicit configurations are not allowed.`);
  }
};

const cleanupResult = async (
  prepared: PreparedPairedRepositories
): Promise<{ readonly status: 'CLEANED' | 'RETAINED'; readonly error?: string }> => {
  try {
    await prepared.cleanup();
    return { status: 'CLEANED' };
  } catch (error: unknown) {
    return { status: 'RETAINED', error: errorMessage(error) };
  }
};

export async function executeAuthoritativePair(
  input: PairedExecutionInput,
  dependencies: PairedExecutionDependencies
): Promise<PairedExecutionResult> {
  validateInput(input);
  const stableInput = structuredClone(input);
  const preparationInput: PairedRepositoryPreparationInput = {
    sourceRepository: stableInput.approvedDisposableSourceRepository,
    category: stableInput.category,
    issueSpec: stableInput.issueSpec,
    targetFiles: stableInput.targetFiles,
    testFiles: stableInput.testFiles,
    fixtureFiles: stableInput.fixtureFiles
  };
  const prepare = dependencies.prepareRepositories ?? preparePairedRepositories;
  const prepared = await prepare(preparationInput);
  const identity = createSharedIds();
  const completedRuns: PairedTreatmentEvidence[] = [];
  let activeMode: ExperimentMode = 'BASELINE';

  const executeTreatment = async (
    mode: ExperimentMode,
    repositoryPath: string
  ): Promise<PairedTreatmentEvidence> => {
    activeMode = mode;
    const request = createRequest(stableInput, repositoryPath, mode, identity);
    let response: Awaited<ReturnType<PairedExecutionDependencies['executeEndpoint']>>;
    try {
      response = await dependencies.executeEndpoint(input.taskId, request);
    } catch (error: unknown) {
      throw new PairedStageError(mode, `Execution endpoint failed: ${errorMessage(error)}`, mode);
    }
    if (response.statusCode !== 200) {
      const bodyError = typeof response.body === 'object' && response.body !== null &&
        'error' in response.body && typeof response.body.error === 'string'
        ? response.body.error : `Execution endpoint returned HTTP ${response.statusCode}.`;
      throw new PairedStageError(mode, bodyError, mode, response.statusCode);
    }

    let session: ReturnType<typeof readSession>;
    try {
      session = readSession(response.body);
    } catch (error: unknown) {
      throw new PairedStageError(mode, errorMessage(error), mode, response.statusCode);
    }
    let artifact: StoredRunV5 | null;
    try {
      artifact = await dependencies.readStoredRun(session.runId);
    } catch (error: unknown) {
      throw new PairedStageError(mode, `V5 artifact retrieval failed: ${errorMessage(error)}`, mode);
    }
    if (artifact === null) {
      throw new PairedStageError(mode, `Persisted V5 artifact is missing for run ${session.runId}.`, mode);
    }
    const evidence = Object.freeze({ mode, runId: session.runId, artifact });
    completedRuns.push(evidence);
    try {
      validateRunArtifact(evidence, stableInput, prepared, identity);
    } catch (error: unknown) {
      throw new PairedStageError(mode, errorMessage(error), mode);
    }
    if (session.failureCategory === 'ROLLBACK_FAILURE' || session.rollbackStatus === 'FAILED') {
      throw new PairedStageError(
        mode,
        'Repository rollback failed; the disposable copy is retained and the pair is not continued.',
        mode,
        response.statusCode
      );
    }
    return evidence;
  };

  try {
    const baseline = await executeTreatment('BASELINE', prepared.baseline.repositoryPath);
    const multiAgent = await executeTreatment('MULTI_AGENT', prepared.multiAgent.repositoryPath);
    activeMode = 'MULTI_AGENT';
    try {
      validatePairArtifacts(baseline, multiAgent, identity);
    } catch (error: unknown) {
      throw new PairedStageError('PAIR_VALIDATION', errorMessage(error), activeMode);
    }

    let report: AuthoritativePairingReport | undefined;
    try {
      report = await dependencies.readAuthoritativePairing();
    } catch (error: unknown) {
      throw new PairedStageError('ANALYTICS', `Analytics pairing evidence unavailable: ${errorMessage(error)}`);
    }
    if (report === undefined) {
      throw new PairedStageError('ANALYTICS', 'Analytics pairing report is unavailable.');
    }
    const authoritativePair = findPair(report, identity);
    if (authoritativePair === undefined) {
      throw new PairedStageError('ANALYTICS', 'Analytics did not return the planned authoritative pair.');
    }
    if (
      authoritativePair.completeness !== 'COMPLETE' ||
      authoritativePair.comparability !== 'COMPARABLE' ||
      authoritativePair.comparable !== true ||
      authoritativePair.exclusionReasons.length !== 0 ||
      authoritativePair.members.length !== 2
    ) {
      const cleanup = await cleanupResult(prepared);
      return Object.freeze({
        status: 'NON_COMPARABLE',
        identity,
        completedRuns: Object.freeze([...completedRuns]),
        failure: {
          phase: 'ANALYTICS' as const,
          message: `Analytics excluded the planned pair: ${authoritativePair.exclusionReasons.join(', ') || authoritativePair.comparability}.`
        },
        repositoryPaths: {
          baseline: prepared.baseline.repositoryPath,
          multiAgent: prepared.multiAgent.repositoryPath
        },
        cleanup,
        authoritativePair
      });
    }
    const cleanup = await cleanupResult(prepared);
    return Object.freeze({
      status: 'COMPLETE',
      identity,
      baseline,
      multiAgent,
      authoritativePair,
      cleanup
    });
  } catch (error: unknown) {
    const failure: PairedExecutionFailure = error instanceof PairedStageError
      ? Object.freeze({
        phase: error.phase,
        ...(error.treatment === undefined ? {} : { treatment: error.treatment }),
        ...(error.statusCode === undefined ? {} : { statusCode: error.statusCode }),
        message: error.message
      })
      : Object.freeze({ phase: activeMode, treatment: activeMode, message: errorMessage(error) });
    const cleanup = await cleanupResult(prepared);
    return Object.freeze({
      status: 'INCOMPLETE',
      identity,
      completedRuns: Object.freeze([...completedRuns]),
      failure,
      repositoryPaths: {
        baseline: prepared.baseline.repositoryPath,
        multiAgent: prepared.multiAgent.repositoryPath
      },
      cleanup
    });
  }
}
