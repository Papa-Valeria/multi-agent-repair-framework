import { randomUUID } from 'node:crypto';
import { aggregateAuthoritativePairing } from '../analytics/PairedAnalytics.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  aggregateAnalytics, aggregateAnalyticsMode, analyticsTargetSources,
  normalizeAnalyticsSummary, pooledGrounding, ratio, v5AnalyticsMetadata
} from '../analytics/AnalyticsSemantics.js';
import { buildAuthoritativePairs } from '../analytics/AuthoritativePairing.js';
import { createFixtureIdentity } from '../experiments/FixtureIdentity.js';
import { measurePatchGrounding } from '../git/UnifiedDiff.js';
import { assertReplicationIdentity } from '../experiments/ReplicationExecutionPlan.js';
import type {
  AggregatedMetricsReport,
  AnalyticsRuntime,
  ExperimentCategory,
  ExperimentMetadata,
  ExperimentMode,
  ExperimentModelConfig,
  ExperimentProfileV3,
  ModeAggregateMetrics,
  PairedTaskMetrics,
  RunHistoryFilters,
  RunSummary,
  StoredRun as AnalyticsStoredRun,
  StoredRunV1,
  StoredRunV2,
  StoredRunV3,
  StoredRunV4
} from '../types/analytics.js';
import type { AgentUsage, AutonomousWorkbenchSessionStatus, ComputationalTelemetry, OracleStatus, TestExecutionReport, WorkbenchSessionState } from '../types/domain.js';
import type {
  ConfigFingerprintPayloadV1,
  ExperimentProfileV5,
  FixtureIdentityV5,
  FixtureSnapshotV5,
  HumanFinalizationV5,
  OracleRequirementsV5,
  ReplicationIdentityV5,
  RuntimeIdentityV5,
  StoredRunV5
} from '../types/experimentV5.js';
import {
  CONFIG_FINGERPRINT_V1,
  PATCH_HASH_V1
} from '../types/experimentV5.js';
import type { V5RuntimeRecords } from '../types/experimentV5Runtime.js';
import type { PersistedStoredRun } from '../types/storedRun.js';
import { parsePytestSummary } from '../verification/PytestSummaryParser.js';
import type { SemgrepProfile } from '../verification/SemgrepProfile.js';
import {
  assertStoredRunV5Invariants,
  parseStoredRunV5
} from './ArtifactPersistenceInvariants.js';
import {
  assertStoredRunV2PersistenceInvariants,
  assertStoredRunV3PersistenceInvariants,
  assertStoredRunV4PersistenceInvariants
} from './ArtifactPersistenceInvariants.js';

type LegacyStoredRun = AnalyticsStoredRun;
type StoredRun = PersistedStoredRun;

function runtimeForStoredRun(run: StoredRun): AnalyticsRuntime {
  if (run.schemaVersion !== 5 || !run.experimentProfile.runtimeIdentity.identityObserved) return 'UNKNOWN';
  const runtime = run.experimentProfile.runtimeIdentity.runtime;
  return runtime === 'PYTHON_PYTEST' || runtime === 'JAVA_JUNIT' ? runtime : 'UNKNOWN';
}

export interface ArtifactReadError {
  readonly file: string;
  readonly message: string;
}

export interface StoredRunV5SaveContext {
  readonly mode: ExperimentMode;
  readonly modelConfig: ExperimentModelConfig;
  readonly category: ExperimentCategory;
  readonly experimentProfile: ExperimentProfileV3;
  readonly targetSources: Readonly<Record<string, string>>;
  readonly testSources: Readonly<Record<string, string>>;
  readonly fixtureVersion: string;
  readonly runtimeIdentity: RuntimeIdentityV5;
  readonly semgrepProfile: SemgrepProfile;
  readonly oracleRequirements: OracleRequirementsV5;
  readonly plannedReplicationIdentity: ReplicationIdentityV5;
  readonly runtimeReplicationIdentity: ReplicationIdentityV5;
  readonly runtimeRecords: V5RuntimeRecords;
  readonly humanFinalization?: HumanFinalizationV5;
}

export class TelemetryStorage {
  constructor(private readonly storageDirectory = path.resolve(process.cwd(), 'experiments_log')) { }
  private static readonly LEGACY_INFERENCE_TIMEOUT_MS = 120_000;

  private normalizeTelemetry(
    telemetry: ComputationalTelemetry
  ): ComputationalTelemetry {
    const tokenValuesAvailable =
      typeof telemetry.promptTokens === 'number' &&
      typeof telemetry.completionTokens === 'number';

    const tokenUsageAvailable =
      typeof telemetry.tokenUsageAvailable === 'boolean'
        ? telemetry.tokenUsageAvailable &&
        tokenValuesAvailable
        : tokenValuesAvailable;

    const storedCoderUsage =
      telemetry.agentUsage?.CODER;

    const storedReviewerUsage =
      telemetry.agentUsage?.REVIEWER;

    const coderPromptTokens =
      storedCoderUsage
        ?.promptTokens ??
      null;

    const coderCompletionTokens =
      storedCoderUsage
        ?.completionTokens ??
      null;


    const coderValuesAvailable =
      typeof coderPromptTokens === 'number' &&
      typeof coderCompletionTokens === 'number';

    const coderTokenUsageAvailable =
      storedCoderUsage !== undefined &&
      (
        typeof storedCoderUsage
          .tokenUsageAvailable === 'boolean'
          ? storedCoderUsage
            .tokenUsageAvailable &&
          coderValuesAvailable
          : coderValuesAvailable
      );

    const coderUsage: AgentUsage = {
      promptTokens:
        coderTokenUsageAvailable
          ? coderPromptTokens
          : null,

      completionTokens:
        coderTokenUsageAvailable
          ? coderCompletionTokens
          : null,

      tokenUsageAvailable:
        coderTokenUsageAvailable,

      inferenceDurationMs:
        storedCoderUsage
          ?.inferenceDurationMs ??
        0
    };

    const reviewerPromptTokens =
      storedReviewerUsage
        ?.promptTokens ??
      null;

    const reviewerCompletionTokens =
      storedReviewerUsage
        ?.completionTokens ??
      null;

    const reviewerValuesAvailable =
      typeof reviewerPromptTokens ===
      'number' &&
      typeof reviewerCompletionTokens ===
      'number';

    const reviewerTokenUsageAvailable =
      storedReviewerUsage !== undefined &&
      (
        typeof storedReviewerUsage
          .tokenUsageAvailable === 'boolean'
          ? storedReviewerUsage
            .tokenUsageAvailable &&
          reviewerValuesAvailable
          : reviewerValuesAvailable
      );

    const reviewerUsage: AgentUsage = {
      promptTokens:
        reviewerTokenUsageAvailable
          ? reviewerPromptTokens
          : null,

      completionTokens:
        reviewerTokenUsageAvailable
          ? reviewerCompletionTokens
          : null,

      tokenUsageAvailable:
        reviewerTokenUsageAvailable,

      inferenceDurationMs:
        storedReviewerUsage
          ?.inferenceDurationMs ??
        0
    };

    const oracleDurationAvailable =
      telemetry.oracleDurationAvailable === true &&
      typeof telemetry.oracleDurationMs === 'number' &&
      Number.isFinite(
        telemetry.oracleDurationMs
      ) &&
      telemetry.oracleDurationMs >= 0;

    return {
      ...telemetry,

      promptTokens:
        tokenUsageAvailable
          ? telemetry.promptTokens
          : null,

      completionTokens:
        tokenUsageAvailable
          ? telemetry.completionTokens
          : null,

      tokenUsageAvailable,

      oracleDurationMs:
        oracleDurationAvailable
          ? telemetry.oracleDurationMs
          : null,

      oracleDurationAvailable,

      agentUsage: {
        CODER: coderUsage,
        REVIEWER: reviewerUsage
      }
    };
  }

  private totalTokens(promptTokens: number | null, completionTokens: number | null, tokenUsageAvailable: boolean): number | null {
    if (!tokenUsageAvailable || promptTokens === null || completionTokens === null) {
      return null;
    }

    return promptTokens + completionTokens;
  }

  private resolveAutonomousStatus(session: WorkbenchSessionState): NonNullable<WorkbenchSessionState['autonomousStatus']> {
    if (
      session.autonomousStatus !== undefined
    ) {
      return session.autonomousStatus;
    }

    if (
      session.status === 'CONVERGED' ||
      session.status === 'UNRESOLVED' ||
      session.status === 'FAILED' ||
      session.status === 'INFRASTRUCTURE_ERROR'
    ) {
      return session.status;
    }

    throw new Error(
      `La sessione ${session.taskId} non contiene ` +
      `un outcome autonomo persistibile.`
    );
  }

  public async saveRun(
    session: WorkbenchSessionState,
    context: StoredRunV5SaveContext
  ): Promise<string> {
    const run = this.materializeStoredRunV5(session, context);
    assertStoredRunV5Invariants(run);
    await this.writeRun(run);
    return run.metadata.runId;
  }

  public async saveLegacyRun(
    session: WorkbenchSessionState,
    mode: ExperimentMode,
    modelConfig: ExperimentModelConfig,
    category: ExperimentCategory,
    experimentProfile: ExperimentProfileV3,
    targetSources: Readonly<Record<string, string>> = {},
    testSources: Readonly<Record<string, string>> = {}
  ): Promise<string> {
    const runId =
      randomUUID();

    const timestamp =
      new Date().toISOString();

    const metadata =
      this.createMetadata(
        session,
        mode,
        modelConfig,
        category,
        runId,
        timestamp
      );

    const run: StoredRunV4 = {
      schemaVersion: 4,

      metadata,

      modelConfig,

      experimentProfile,

      session: {
        ...session,
        runId
      },

      targetSources,

      testSources
    };

    assertStoredRunV4PersistenceInvariants(
      run
    );

    await this.writeRun(
      run
    );

    return runId;
  }

  private materializeStoredRunV5(
    session: WorkbenchSessionState,
    context: StoredRunV5SaveContext
  ): StoredRunV5 {
    const blockers = context.runtimeRecords.materializationBlockers;
    if (blockers.length > 0) {
      throw new Error(
        `StoredRunV5 non materializzabile: ${blockers.join(' | ')}`
      );
    }

    assertReplicationIdentity(context.plannedReplicationIdentity);
    assertReplicationIdentity(context.runtimeReplicationIdentity);
    if (!isDeepStrictEqual(
      context.plannedReplicationIdentity,
      context.runtimeReplicationIdentity
    )) {
      throw new Error(
        'La replication identity runtime differisce dal piano autorevole.'
      );
    }

    const runId = session.runId ?? randomUUID();
    const timestamp = new Date().toISOString();
    const autonomousStatus = this.resolveAutonomousStatus(session);
    const sessionWithRunId: WorkbenchSessionState = {
      ...session,
      runId,
      autonomousStatus
    };
    const legacyProfile = context.experimentProfile;
    const fixtureVersion = context.fixtureVersion;
    if (fixtureVersion.trim().length === 0) {
      throw new Error('fixtureVersion deve essere non vuoto.');
    }
    const capturedFixtureId = createFixtureIdentity({
      category: context.category,
      issueSpec: legacyProfile.fixture.issueSpec,
      targetSources: context.targetSources,
      testSources: context.testSources
    });
    if (capturedFixtureId !== legacyProfile.fixture.id) {
      throw new Error(
        'Fixture identity non corrisponde allo snapshot catturato all’inizio del run.'
      );
    }

    const fixture: FixtureIdentityV5 = {
      fixtureId: legacyProfile.fixture.id,
      fixtureVersion,
      taskId: legacyProfile.fixture.taskId,
      category: legacyProfile.fixture.category,
      targetFiles: legacyProfile.fixture.targetFiles,
      testFiles: legacyProfile.fixture.testFiles,
      issueSpec: legacyProfile.fixture.issueSpec,
      contentHash: legacyProfile.fixture.id
    };
    const fixtureSnapshot: FixtureSnapshotV5 = {
      fixtureId: fixture.fixtureId,
      fixtureVersion,
      manifest: {
        issueSpec: legacyProfile.fixture.issueSpec,
        targetSources: context.targetSources,
        testSources: context.testSources
      },
      contentHash: fixture.contentHash
    };

    const configFingerprintPayload: ConfigFingerprintPayloadV1 = {
      fixtureId: fixture.fixtureId,
      fixtureVersion,
      fixtureContentHash: fixture.contentHash,
      oracleProfileId: legacyProfile.oracleProfileId,
      promptProfileId: legacyProfile.promptProfileId,
      semgrepProfileId: context.semgrepProfile.id,
      semgrepProfileConfigs: context.semgrepProfile.configs,
      oracleRequirements: context.oracleRequirements,
      buildOracleConfig: {
        command: legacyProfile.buildOracleConfig.command,
        args: [...legacyProfile.buildOracleConfig.args],
        ...(legacyProfile.buildOracleConfig.cwd !== undefined
          ? { cwd: legacyProfile.buildOracleConfig.cwd }
          : {}),
        timeoutMs: legacyProfile.buildOracleConfig.timeoutMs,
        envAllowList: [...legacyProfile.buildOracleConfig.envAllowList]
      },
      functionalTestOracleConfig: {
        command: legacyProfile.functionalTestOracleConfig.command,
        args: [...legacyProfile.functionalTestOracleConfig.args],
        cwd: legacyProfile.functionalTestOracleConfig.cwd,
        timeoutMs: legacyProfile.functionalTestOracleConfig.timeoutMs,
        oracleFiles: [
          ...legacyProfile.functionalTestOracleConfig.oracleFiles
        ],
        envAllowList: [
          ...legacyProfile.functionalTestOracleConfig.envAllowList
        ],
        expectedExitPolicy: {
          passExitCodes: [
            ...legacyProfile.functionalTestOracleConfig.expectedExitPolicy
              .passExitCodes
          ],
          failExitCodes: [
            ...legacyProfile.functionalTestOracleConfig.expectedExitPolicy
              .failExitCodes
          ],
          executionErrorExitCodes: [
            ...legacyProfile.functionalTestOracleConfig.expectedExitPolicy
              .executionErrorExitCodes
          ]
        },
        allowImplicitDiscovery:
          legacyProfile.functionalTestOracleConfig.allowImplicitDiscovery
      },
      semgrepConfig: {
        command: legacyProfile.semgrepConfig.command,
        timeoutMs: legacyProfile.semgrepConfig.timeoutMs,
        envAllowList: [...legacyProfile.semgrepConfig.envAllowList]
      },
      modelConfig: context.modelConfig,
      runtimeIdentity: context.runtimeIdentity,
      maxTechnicalAttempts: legacyProfile.limits.maxTechnicalAttempts
    };
    const experimentProfile: ExperimentProfileV5 = {
      oracleProfileId: legacyProfile.oracleProfileId,
      promptProfileId: legacyProfile.promptProfileId,
      semgrepProfile: context.semgrepProfile,
      oracleRequirements: context.oracleRequirements,
      buildOracleConfig: legacyProfile.buildOracleConfig,
      functionalTestOracleConfig:
        legacyProfile.functionalTestOracleConfig,
      semgrepConfig: legacyProfile.semgrepConfig,
      modelConfig: context.modelConfig,
      runtimeIdentity: context.runtimeIdentity,
      fixture,
      limits: {
        maxTechnicalAttempts: legacyProfile.limits.maxTechnicalAttempts,
        semanticIterationTarget: legacyProfile.limits.maxIterations
      },
      configFingerprintPayload,
      configFingerprint:
        CONFIG_FINGERPRINT_V1(configFingerprintPayload)
    };
    return {
      schemaVersion: 5,
      ...(context.humanFinalization === undefined
        ? {} : { humanFinalization: context.humanFinalization }),
      ...(context.runtimeRecords.observationVersion !== undefined
        ? {
          observationVersion: context.runtimeRecords.observationVersion
        }
        : {}),
      ...(context.runtimeRecords.technicalGateObservations !== undefined
        ? { technicalGateObservations: context.runtimeRecords.technicalGateObservations }
        : {}),
      metadata: {
        runId,
        taskId: session.taskId,
        category: context.category,
        mode: context.mode,
        timestamp,
        status: autonomousStatus,
        inferenceTimeoutMs: context.modelConfig.inferenceTimeoutMs
      },
      experimentProfile,
      fixtureSnapshot,
      replication: context.runtimeReplicationIdentity,
      coderInvocations: context.runtimeRecords.coderInvocations,
      technicalAttempts: context.runtimeRecords.technicalAttempts,
      candidates: context.runtimeRecords.candidates,
      semanticIterations: context.runtimeRecords.semanticIterations,
      reviewerInvocations: context.runtimeRecords.reviewerInvocations,
      session: sessionWithRunId
    };
  }

  public async updateRun(
    runId: string,
    session: WorkbenchSessionState,
    humanFinalization?: HumanFinalizationV5
  ): Promise<void> {
    const existing =
      await this.getRun(
        runId
      );

    if (!existing) {
      throw new Error(
        `Run analytics non trovato: ${runId}`
      );
    }

    if (
      existing.schemaVersion === 1
    ) {
      throw new Error(
        `Il run legacy ${runId} non può essere ` +
        `aggiornato senza un profilo sperimentale completo.`
      );
    }

    if (existing.schemaVersion === 5) {
      const updated = this.updateStoredRunV5Finalization(
        existing,
        session,
        humanFinalization
      );
      await this.writeRun(updated, runId);
      return;
    }
    if (humanFinalization !== undefined) {
      throw new Error('HumanFinalizationV5 richiede un artifact V5.');
    }

    const metadata =
      this.createMetadata(
        session,
        existing.metadata.mode,
        existing.modelConfig,
        existing.metadata.category,
        runId,
        existing.metadata.timestamp
      );

    if (
      existing.schemaVersion === 2
    ) {
      const updated: StoredRunV2 = {
        ...existing,

        schemaVersion: 2,

        session: {
          ...session,
          runId
        },

        metadata
      };

      assertStoredRunV2PersistenceInvariants(
        updated
      );

      await this.writeRun(
        updated,
        runId
      );

      return;
    }

    if (existing.schemaVersion === 3) {
      const updated: StoredRunV3 = {
        ...existing,

        schemaVersion: 3,

        session: {
          ...session,
          runId
        },

        metadata
      };

      assertStoredRunV3PersistenceInvariants(
        updated
      );

      await this.writeRun(
        updated,
        runId
      );
      return;
    }

    const updated: StoredRunV4 = {
      ...existing,

      schemaVersion: 4,

      session: {
        ...session,
        runId
      },

      metadata
    };

    assertStoredRunV4PersistenceInvariants(
      updated
    );

    await this.writeRun(
      updated,
      runId
    );

  }

  private updateStoredRunV5Finalization(
    run: StoredRunV5,
    session: WorkbenchSessionState,
    humanFinalization?: HumanFinalizationV5
  ): StoredRunV5 {
    const omitFinalization = (value: WorkbenchSessionState) => {
      const {
        finalizationStatus: _finalizationStatus,
        approvalCommitHash: _approvalCommitHash,
        isHumanAugmented: _isHumanAugmented,
        rollbackResult: _rollbackResult,
        finalPatch: _finalPatch,
        ...autonomousHistory
      } = value;
      return autonomousHistory;
    };

    if (
      !isDeepStrictEqual(
        omitFinalization(run.session),
        omitFinalization(session)
      )
    ) {
      throw new Error(
        `L'aggiornamento del run V5 ${run.metadata.runId} ` +
        'non può modificare la storia autonoma.'
      );
    }

    const observedHumanFinalization = humanFinalization ?? run.humanFinalization;
    if (run.humanFinalization !== undefined &&
        !isDeepStrictEqual(run.humanFinalization, observedHumanFinalization)) {
      throw new Error('La provenance della finalizzazione umana già registrata è immutabile.');
    }
    let candidates = run.candidates;
    if (session.isHumanAugmented === true && observedHumanFinalization === undefined) {
      if (session.finalizationStatus === 'NOT_FINALIZED') {
        throw new Error(
          `Il run V5 ${run.metadata.runId} non può registrare ` +
          'provenance Human-Augmented prima della finalizzazione.'
        );
      }
      if (session.finalPatch === undefined) {
        throw new Error(
          `Il run V5 ${run.metadata.runId} dichiara Human-Augmented ` +
          'senza una patch finale.'
        );
      }

      const humanPatch = session.finalPatch;
      const finalCandidateOrdinal =
        run.semanticIterations.at(-1)?.candidateOrdinal;
      let humanOverrideRecorded = false;
      candidates = run.candidates.map((candidate) => {
        if (
          candidate.candidateOrdinal !== finalCandidateOrdinal
        ) {
          return candidate;
        }
        humanOverrideRecorded = true;
        return {
          ...candidate,
          patch: {
            ...candidate.patch,
            humanOverride: {
                patch: humanPatch,
                patchHash: PATCH_HASH_V1(humanPatch)
            }
          }
        };
      });

      if (!humanOverrideRecorded) {
        throw new Error(
          `Il run V5 ${run.metadata.runId} non contiene ` +
          'il candidato autonomo cui associare l’override umano.'
        );
      }
    }

    const updated: StoredRunV5 = {
      ...run,
      candidates,
      ...(observedHumanFinalization === undefined
        ? {} : { humanFinalization: observedHumanFinalization }),
      session: {
        ...run.session,
        finalizationStatus: session.finalizationStatus,
        ...(session.approvalCommitHash === undefined
          ? {}
          : { approvalCommitHash: session.approvalCommitHash }),
        isHumanAugmented: session.isHumanAugmented ?? false,
        ...(session.rollbackResult === undefined
          ? {}
          : { rollbackResult: session.rollbackResult }),
        ...(session.finalPatch === undefined
          ? {}
          : { finalPatch: session.finalPatch })
      }
    };

    assertStoredRunV5Invariants(updated);
    return updated;
  }

  public async getRun(runId: string): Promise<StoredRun | null> {
    if (!/^[a-f0-9-]{36}$/i.test(runId)) return null;
    const entries = await this.readStoredRuns();
    const run = entries.find((entry) => entry.metadata.runId === runId);
    if (!run || run.schemaVersion === 5) {
      return run ?? null;
    }
    return this.materializeRun(run);
  }

  public async listRuns(filters: RunHistoryFilters = {}, onReadError?: (error: ArtifactReadError) => void): Promise<RunSummary[]> {
    const runs = await this.readRuns(onReadError);
    return runs
      .filter((run) => !filters.mode || run.metadata.mode === filters.mode)
      .filter((run) => !filters.category || run.metadata.category === filters.category)
      .filter((run) => !filters.runtime || runtimeForStoredRun(run) === filters.runtime)
      .map((run) => this.toSummary(run))
      .filter((run) => !filters.modelName || run.metadata.modelName === filters.modelName)
      .sort((left, right) => right.metadata.timestamp.localeCompare(left.metadata.timestamp) ||
        left.metadata.runId.localeCompare(right.metadata.runId));
  }

  public async getAggregatedMetrics(filters: RunHistoryFilters = {}, onReadError?: (error: ArtifactReadError) => void): Promise<AggregatedMetricsReport> {
    const allStoredRuns = await this.readRuns(onReadError);
    const storedRuns = allStoredRuns
      .filter((run) => !filters.mode || run.metadata.mode === filters.mode)
      .filter((run) => !filters.category || run.metadata.category === filters.category)
      .filter((run) => !filters.runtime || runtimeForStoredRun(run) === filters.runtime);
    const runs = storedRuns
      .map((run) => this.toSummary(run))
      .filter((run) => !filters.modelName || run.metadata.modelName === filters.modelName);
    const summaries = runs.sort((left, right) => left.metadata.timestamp.localeCompare(right.metadata.timestamp) ||
      left.metadata.runId.localeCompare(right.metadata.runId));
    const baseline = summaries.filter((run) => run.metadata.mode === 'BASELINE');
    const multiAgent = summaries.filter((run) => run.metadata.mode === 'MULTI_AGENT');
    const pairedTasks = this.buildPairs(
      baseline.filter((run) => run.schemaVersion !== 5),
      multiAgent.filter((run) => run.schemaVersion !== 5)
    );
    const eligibleRecoveryPairs = pairedTasks.filter((pair) => pair.baseline.metadata.autonomousStatus === 'UNRESOLVED');
    const infrastructureExcludedPairs = pairedTasks.filter((pair) => pair.baseline.metadata.autonomousStatus === 'INFRASTRUCTURE_ERROR');
    const otherFailureExcludedPairs = pairedTasks.filter((pair) => pair.baseline.metadata.autonomousStatus === 'FAILED');
    const recovered = eligibleRecoveryPairs.filter((pair) => pair.recoveredAfterRefinement).length;
    const autonomousRecoveryEligiblePairs = eligibleRecoveryPairs.length;
    const autonomousRecoveryInfrastructureExcludedPairs = infrastructureExcludedPairs.length;
    const autonomousRecoveryOtherFailureExcludedPairs = otherFailureExcludedPairs.length;
    const baselineFailuresInPairs = autonomousRecoveryEligiblePairs;

    const analytics = aggregateAnalytics(summaries);

    const comparableOracleDurationRuns =
      summaries.filter(
        (run) =>
          run.metrics.oracleDurationComparable &&
          run.metrics.oracleDurationMs !== null
      );

    const oracleDurationComparableRunCount =
      comparableOracleDurationRuns.length;

    const oracleDurationExcludedLegacyRunCount =
      summaries.filter(
        (run) =>
          !run.metrics.oracleDurationComparable
      ).length;
    const storedV5RuntimeByRunId = new Map<string, AnalyticsRuntime[]>();
    for (const run of allStoredRuns) {
      if (run.schemaVersion !== 5) continue;
      const runtimes = storedV5RuntimeByRunId.get(run.metadata.runId) ?? [];
      runtimes.push(runtimeForStoredRun(run));
      storedV5RuntimeByRunId.set(run.metadata.runId, runtimes);
    }
    const runtimeEligiblePairRunIds = filters.runtime
      ? new Set(buildAuthoritativePairs(allStoredRuns.filter((run) => run.schemaVersion === 5))
        .filter((group) => group.members.every((member) => {
          const runtimes = storedV5RuntimeByRunId.get(member.runId);
          return runtimes !== undefined && runtimes.length > 0 &&
            runtimes.every((runtime) => runtime === filters.runtime);
        }))
        .flatMap((group) => group.members.map((member) => member.runId)))
      : null;
    return {
      authoritativePairing: aggregateAuthoritativePairing(storedRuns.flatMap((run) => {
        if (run.schemaVersion !== 5 || filters.modelName && run.experimentProfile.modelConfig.modelName !== filters.modelName) return [];
        if (runtimeEligiblePairRunIds && !runtimeEligiblePairRunIds.has(run.metadata.runId)) return [];
        const summary = this.toSummary(run);
        if (!summary.analytics) throw new Error('Validated V5 is missing its normalized analytics view.');
        return [{ run, analytics: summary.analytics }];
      })),
      legacyPairingKind: 'LEGACY_HEURISTIC',
      generatedAt: summaries.at(-1)?.metadata.timestamp ?? null,
      totalRuns: summaries.length,
      analytics,
      comparison: {
        kind: 'UNPAIRED',
        v5Pairing: 'DEFERRED_PHASE_13',
        modes: { BASELINE: aggregateAnalytics(baseline, true), MULTI_AGENT: aggregateAnalytics(multiAgent, true) }
      },
      modes: {
        BASELINE: this.aggregateMode(baseline),
        MULTI_AGENT: this.aggregateMode(multiAgent)
      },
      autonomousRecoveryRatePct: autonomousRecoveryEligiblePairs === 0 ? null : (recovered / autonomousRecoveryEligiblePairs) * 100,
      autonomousRecoveryEligiblePairs,
      autonomousRecoveryInfrastructureExcludedPairs,
      autonomousRecoveryOtherFailureExcludedPairs,
      baselineFailuresInPairs,
      averageTokensPerVerifiedRun: analytics.metrics.verifiedTokens.value,
      averageOracleDurationMs:
        this.averageNullable(
          comparableOracleDurationRuns.map(
            (run) =>
              run.metrics.oracleDurationMs
          )
        ),

      oracleDurationComparableRunCount,

      oracleDurationExcludedLegacyRunCount,
      averageProcessCodeChurnLines:
        this.average(
          summaries.map(
            (run) =>
              run.metrics.processAddedLines +
              run.metrics.processDeletedLines
          )
        ),

      averageFinalCodeChurnLines:
        this.average(
          summaries.map(
            (run) =>
              run.metrics.finalAddedLines +
              run.metrics.finalDeletedLines
          )
        ),
      pairedTasks,
      humanOverrideRatePct: analytics.approvedHumanAugmented.value
    };
  }

  public async compareTask(
    taskId: string,
    filters: Pick<RunHistoryFilters, 'category' | 'modelName' | 'runtime'> & {
      readonly apiBaseUrl?: string;
      readonly seed?: number;
      readonly temperature?: number;
      readonly topP?: number;
      readonly inferenceTimeoutMs?: number;
    } = {}
  ): Promise<{ baseline: RunSummary | null; multiAgent: RunSummary | null }> {
    const runs = (await this.listRuns(filters)).filter((run) =>
      run.metadata.taskId === taskId &&
      (!filters.apiBaseUrl || run.metadata.apiBaseUrl === filters.apiBaseUrl) &&
      (filters.seed === undefined || run.metadata.seed === filters.seed) &&
      (filters.temperature === undefined || run.metadata.temperature === filters.temperature) &&
      (filters.topP === undefined || run.metadata.topP === filters.topP) &&
      (
        filters.inferenceTimeoutMs === undefined ||
        (
          run.comparability
            .inferenceTimeoutObserved &&
          run.metadata
            .inferenceTimeoutMs ===
          filters.inferenceTimeoutMs
        )
      )
    );
    const pairs = this.buildPairs(
      runs.filter((run) => run.schemaVersion !== 5 && run.metadata.mode === 'BASELINE'),
      runs.filter((run) => run.schemaVersion !== 5 && run.metadata.mode === 'MULTI_AGENT')
    );
    const latestPair = pairs.sort((left, right) =>
      right.multiAgent.metadata.timestamp.localeCompare(left.multiAgent.metadata.timestamp)
    )[0];
    return latestPair
      ? { baseline: latestPair.baseline, multiAgent: latestPair.multiAgent }
      : { baseline: null, multiAgent: null };
  }

  private async readRuns(onReadError?: (error: ArtifactReadError) => void): Promise<StoredRun[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.storageDirectory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const runs: StoredRun[] = [];
    for (const file of names.filter((name) => name.endsWith('.json')).sort()) {
      try {
        const parsed: unknown = JSON.parse(await fs.readFile(path.join(this.storageDirectory, file), 'utf8'));
        let run: StoredRun;
        if (typeof parsed === 'object' && parsed !== null && 'schemaVersion' in parsed && parsed.schemaVersion === 5) {
          run = parseStoredRunV5(parsed);
        } else if (this.isLegacyStoredRun(parsed)) {
          run = parsed;
        } else {
          throw new Error('Artifact does not match a supported stored-run schema.');
        }
        this.toSummary(run);
        runs.push(run);
      } catch (error: unknown) {
        const diagnostic = { file, message: error instanceof Error ? error.message : String(error) };
        if (onReadError) onReadError(diagnostic);
        else console.error('[ArtifactHistoryError]', diagnostic);
      }
    }
    return runs;
  }

  private async readStoredRuns(): Promise<StoredRun[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.storageDirectory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }

    const runs: StoredRun[] = [];
    for (const name of names.filter((entry) => entry.endsWith('.json'))) {
      const fullPath = path.join(this.storageDirectory, name);
      const text = await fs.readFile(fullPath, 'utf8');
      const parsed: unknown = JSON.parse(text);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'schemaVersion' in parsed &&
        parsed.schemaVersion === 5
      ) {
        runs.push(parseStoredRunV5(parsed));
      } else if (this.isLegacyStoredRun(parsed)) {
        runs.push(parsed);
      }
    }
    return runs;
  }

  private isStringRecord(
    value: unknown
  ): value is Readonly<Record<string, string>> {
    return (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.entries(value).every(
        ([file, content]) =>
          file.trim().length > 0 &&
          !/[\u0000-\u001F\u007F]/.test(file) &&
          typeof content === 'string'
      )
    );
  }

  private isLegacyStoredRun(
    value: unknown
  ): value is LegacyStoredRun {
    if (
      typeof value !== 'object' ||
      value === null
    ) {
      return false;
    }

    const candidate =
      value as Partial<LegacyStoredRun>;

    const schemaVersionValid =
      candidate.schemaVersion === 1 ||
      candidate.schemaVersion === 2 ||
      candidate.schemaVersion === 3 ||
      candidate.schemaVersion === 4;

    const profileRequired =
      candidate.schemaVersion === 2 ||
      candidate.schemaVersion === 3 ||
      candidate.schemaVersion === 4;

    const experimentProfileValid =
      !profileRequired ||
      (
        'experimentProfile' in candidate &&
        typeof candidate.experimentProfile === 'object' &&
        candidate.experimentProfile !== null
      );

    const issueSpecRequired =
      candidate.schemaVersion === 3 ||
      candidate.schemaVersion === 4;

    const issueSpecValid =
      !issueSpecRequired ||
      (
        'experimentProfile' in candidate &&
        typeof candidate.experimentProfile === 'object' &&
        candidate.experimentProfile !== null &&
        'fixture' in candidate.experimentProfile &&
        typeof candidate.experimentProfile.fixture === 'object' &&
        candidate.experimentProfile.fixture !== null &&
        'issueSpec' in candidate.experimentProfile.fixture &&
        typeof candidate.experimentProfile.fixture.issueSpec ===
        'string'
      );

    const v4TestSourcesValid =
      candidate.schemaVersion !== 4 ||
      (
        'testSources' in candidate &&
        this.isStringRecord(
          candidate.testSources
        )
      );

    const targetSourcesValid =
      'targetSources' in candidate &&
      this.isStringRecord(
        candidate.targetSources
      );

    return schemaVersionValid &&
      experimentProfileValid &&
      issueSpecValid &&
      targetSourcesValid &&
      v4TestSourcesValid &&
      typeof candidate.metadata?.runId === 'string' &&
      typeof candidate.metadata.taskId === 'string' &&
      (
        candidate.metadata.mode === 'BASELINE' ||
        candidate.metadata.mode === 'MULTI_AGENT'
      ) &&
      typeof candidate.session?.taskId === 'string' &&
      Array.isArray(
        candidate.session.iterations
      );
  }

  private materializeRun(
    run: LegacyStoredRun
  ): LegacyStoredRun {
    if (
      run.schemaVersion === 2 ||
      run.schemaVersion === 3 ||
      run.schemaVersion === 4
    ) {
      return run;
    }

    return this.normalizeLegacyV1(
      run
    );
  }

  private async writeRun(run: StoredRun, existingRunId?: string): Promise<void> {
    await fs.mkdir(this.storageDirectory, { recursive: true });
    const filename = existingRunId
      ? (await this.findFilename(existingRunId)) ?? this.filename(run)
      : this.filename(run);
    const destination = path.join(this.storageDirectory, filename);
    const temporary = `${destination}.${randomUUID()}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
    await fs.rename(temporary, destination);
  }

  private async findFilename(runId: string): Promise<string | null> {
    const names = await fs.readdir(this.storageDirectory);
    return names.find((name) => name.endsWith('.json') && name.includes(runId)) ?? null;
  }

  private filename(run: StoredRun): string {
    const task = run.metadata.taskId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'task';
    const timestamp = run.metadata.timestamp.replace(/[:.]/g, '-');
    return `${task}_${run.metadata.mode}_${timestamp}_${run.metadata.runId}.json`;
  }

  private createMetadata(
    session: WorkbenchSessionState,
    mode: ExperimentMode,
    modelConfig: ExperimentModelConfig,
    category: ExperimentCategory,
    runId: string,
    timestamp: string
  ): ExperimentMetadata {

    const telemetry = session.cumulativeTelemetry;
    const autonomousStatus = this.resolveAutonomousStatus(session);
    return {
      runId,
      taskId: session.taskId,
      category,
      mode,
      apiBaseUrl: modelConfig.baseUrl,
      modelName: modelConfig.modelName,
      seed: modelConfig.seed,
      temperature: modelConfig.temperature,
      topP: modelConfig.topP,
      inferenceTimeoutMs: Number.isFinite(modelConfig.inferenceTimeoutMs)
        ? modelConfig.inferenceTimeoutMs
        : TelemetryStorage.LEGACY_INFERENCE_TIMEOUT_MS,
      timestamp,
      status: session.status,
      autonomousStatus,
      finalizationStatus: session.finalizationStatus,
      candidateVerified: session.candidateVerified,
      autonomousRunSucceeded: session.autonomousRunSucceeded,
      totalIterations: session.currentIteration,
      totalTokens: this.totalTokens(telemetry.promptTokens, telemetry.completionTokens, telemetry.tokenUsageAvailable),
      tokenUsageAvailable: telemetry.tokenUsageAvailable,
      totalDurationMs: telemetry.totalDurationMs,
      inferenceDurationMs: telemetry.inferenceDurationMs,
      oracleDurationMs: telemetry.oracleDurationMs,
      orchestrationOverheadMs: telemetry.orchestrationOverheadMs,
      orchestrationOverheadBasis: 'NODE_PROCESS_CPU',
      isHumanAugmented: session.isHumanAugmented ?? false,
      resolutionVerified: session.autonomousRunSucceeded
    };
  }

  private toSummary(input: StoredRun): RunSummary {
    const run = input.schemaVersion === 5 ? input : this.materializeRun(input);
    const targetSources = analyticsTargetSources(run);
    const finalIteration = run.session.iterations.at(-1);
    const report = finalIteration?.verification.testReport;
    const processLines = run.session.iterations.reduce(
      (totals, iteration) => {
        const patchChanges = iteration.patchChanges ?? this.countPatchLines(iteration.patchDiff);
        return {
          added: totals.added + patchChanges.addedLines,
          deleted: totals.deleted + patchChanges.deletedLines
        };
      },
      {
        added: 0,
        deleted: 0
      }
    );
    const finalPatchChanges = finalIteration?.patchChanges ?? this.countPatchLines(finalIteration?.patchDiff ?? '');

    const findings = finalIteration?.verification.sastFindings ?? [];
    const processGrounding = targetSources === null
      ? { hunks: null, ungroundedHunks: null, oldSideLines: null, ungroundedLines: null }
      : run.session.iterations.reduce(
      (totals, iteration) => {
        const measured = iteration.patchDiff
          ? measurePatchGrounding(iteration.patchDiff, targetSources)
          : { hunks: 0, ungroundedHunks: 0, oldSideLines: 0, ungroundedLines: 0 };
        return {
          hunks: totals.hunks + measured.hunks,
          ungroundedHunks: totals.ungroundedHunks + measured.ungroundedHunks,
          oldSideLines: totals.oldSideLines + measured.oldSideLines,
          ungroundedLines: totals.ungroundedLines + measured.ungroundedLines
        };
      },
      { hunks: 0, ungroundedHunks: 0, oldSideLines: 0, ungroundedLines: 0 }
    );
    const finalPatchDiff = finalIteration?.patchDiff ?? '';
    const finalGrounding = targetSources === null
      ? { hunks: null, ungroundedHunks: null, oldSideLines: null, ungroundedLines: null }
      : finalPatchDiff.length > 0 ? measurePatchGrounding(finalPatchDiff, targetSources) :
      { hunks: 0, ungroundedHunks: 0, oldSideLines: 0, ungroundedLines: 0 };
    const totalTests = report?.totalTests ?? 0;
    const cumulativeTelemetry = run.session.cumulativeTelemetry;
    const agentUsage =
      cumulativeTelemetry.agentUsage ?? {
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
      };

    const metadata = run.schemaVersion === 5 ? v5AnalyticsMetadata(run) : run.metadata;
    const currentSchemaObserved =
      run.schemaVersion === 2 ||
      run.schemaVersion === 3 ||
      run.schemaVersion === 4 ||
      run.schemaVersion === 5;

    const inferenceTimeoutObserved =
      currentSchemaObserved;

    const agentUsageObserved =
      currentSchemaObserved;

    const oracleDurationComparable =
      currentSchemaObserved &&
      cumulativeTelemetry.oracleDurationAvailable === true &&
      cumulativeTelemetry.oracleDurationMs !== null;


    const summary: RunSummary = {
      runtime: runtimeForStoredRun(run),
      metadata,
      fixtureId:
        run.schemaVersion === 1
          ? null
          : run.schemaVersion === 5 ? run.experimentProfile.fixture.fixtureId : run.experimentProfile.fixture.id,
      comparability: {
        inferenceTimeoutObserved,
        agentUsageObserved
      },
      metrics: {
        candidateVerified: metadata.candidateVerified,
        autonomousRunSucceeded: metadata.autonomousRunSucceeded,
        resolutionVerified: metadata.resolutionVerified,
        testPassRatePct: totalTests > 0 && report && (report.oracleStatus === 'PASS' || report.oracleStatus === 'FAIL')
          ? report.passRate * 100
          : null,
        testCounts: {
          total: totalTests,
          passed: report?.passedTests ?? 0,
          failed: report?.failedTests ?? 0,
          skipped: report?.skippedTests ?? 0,
          xfailed: report?.xfailedTests ?? 0,
          xpassed: report?.xpassedTests ?? 0,
          errors: report?.errorTests ?? 0
        },
        totalTests,
        passedTests: report?.passedTests ?? 0,
        failedTests: report?.failedTests ?? 0,
        skippedTests: report?.skippedTests ?? 0,
        xfailedTests: report?.xfailedTests ?? 0,
        xpassedTests: report?.xpassedTests ?? 0,
        errorTests: report?.errorTests ?? 0,
        residualSastCount: findings.length,
        sastErrors: findings.filter((finding) => finding.severity === 'ERROR').length,
        sastWarnings: findings.filter((finding) => finding.severity === 'WARNING').length,
        allPatchesApplicable: run.session.iterations.length > 0 && run.session.iterations.every((iteration) => iteration.isApplicable),
        fuzzyFallbackUsed: run.session.iterations.some((iteration) => iteration.fuzzyFallbackUsed ?? iteration.applyMode === 'FUZZY'),
        processPatchGrounding:
          processGrounding,

        processUngroundedOldSideLineRatePct:
          ratio(processGrounding.ungroundedLines, processGrounding.oldSideLines),

        processUngroundedHunkRatePct:
          ratio(processGrounding.ungroundedHunks, processGrounding.hunks),

        finalPatchGrounding:
          finalGrounding,

        finalUngroundedOldSideLineRatePct:
          ratio(finalGrounding.ungroundedLines, finalGrounding.oldSideLines),

        finalUngroundedHunkRatePct:
          ratio(finalGrounding.ungroundedHunks, finalGrounding.hunks),

        patchFlappingDetected:
          run.session.iterations.some(
            (iteration) =>
              iteration.reviewerFeedback
                ?.flappingDetected ??
              false
          ),

        processAddedLines:
          processLines.added,

        processDeletedLines:
          processLines.deleted,

        finalAddedLines:
          finalPatchChanges.addedLines,

        finalDeletedLines:
          finalPatchChanges.deletedLines,
        promptTokens: run.session.cumulativeTelemetry.promptTokens,
        completionTokens: run.session.cumulativeTelemetry.completionTokens,
        tokenUsageAvailable: run.session.cumulativeTelemetry.tokenUsageAvailable,

        coderPromptTokens:
          agentUsageObserved
            ? agentUsage.CODER.promptTokens
            : null,

        coderCompletionTokens:
          agentUsageObserved
            ? agentUsage.CODER
              .completionTokens
            : null,

        coderTokenUsageAvailable:
          agentUsageObserved &&
          agentUsage.CODER
            .tokenUsageAvailable,

        reviewerPromptTokens:
          agentUsageObserved
            ? agentUsage.REVIEWER
              .promptTokens
            : null,

        reviewerCompletionTokens:
          agentUsageObserved
            ? agentUsage.REVIEWER
              .completionTokens
            : null,

        reviewerTokenUsageAvailable:
          agentUsageObserved &&
          agentUsage.REVIEWER
            .tokenUsageAvailable,

        totalTokens: metadata.totalTokens,
        inferenceDurationMs: run.session.cumulativeTelemetry.inferenceDurationMs,
        oracleDurationMs:
          oracleDurationComparable
            ? cumulativeTelemetry.oracleDurationMs
            : null,

        oracleDurationComparable
      }
    };
    return normalizeAnalyticsSummary(run, summary);
  }

  private normalizeLegacyV1(run: StoredRunV1): StoredRunV1 {
    const iterations = run.session.iterations.map((iteration) => {
      const normalizedTelemetry = this.normalizeTelemetry(iteration.telemetry);
      const normalizedIterationAgentUsage = iteration.agentUsage ? this.normalizeTelemetry({
        ...iteration.telemetry,
        agentUsage: iteration.agentUsage
      }).agentUsage : normalizedTelemetry.agentUsage;
      const normalizedIteration = {
        ...iteration,
        telemetry: normalizedTelemetry,
        agentUsage: normalizedIterationAgentUsage
      };
      const report = iteration.verification.testReport as TestExecutionReport;
      const stdout = report.stdout ?? report.rawStdout ?? '';
      const stderr = report.stderr ?? report.rawStderr ?? '';
      const storedOracleStatus = (report as Partial<TestExecutionReport>).oracleStatus;
      if (storedOracleStatus === 'NOT_AVAILABLE') {
        const upgradedReport: TestExecutionReport = {
          ...report,
          oracleStatus: 'NOT_AVAILABLE',
          exitCode: report.exitCode ?? null,
          suitePassed: false,
          timedOut: report.timedOut ?? false,
          oracleFailed: false,
          totalTests: report.totalTests ?? 0,
          passedTests: report.passedTests ?? 0,
          failedTests: report.failedTests ?? 0,
          skippedTests: report.skippedTests ?? 0,
          xfailedTests: report.xfailedTests ?? 0,
          xpassedTests: report.xpassedTests ?? 0,
          errorTests: report.errorTests ?? 0,
          passRate: 0,
          durationMs: report.durationMs ?? report.executionDurationMs,
          stdout,
          stderr,
          rawStdout: report.rawStdout ?? stdout,
          rawStderr: report.rawStderr ?? stderr
        };
        return {
          ...normalizedIteration,
          verification: { ...iteration.verification, verified: false, testReport: upgradedReport }
        };
      }
      const parsedSummary = parsePytestSummary(`${stdout}\n${stderr}`);
      const oracleFailed = report.oracleFailed ?? false;
      if (!parsedSummary) {
        const upgradedReport: TestExecutionReport = {
          ...report,
          oracleStatus: 'EXECUTION_ERROR',
          exitCode: report.exitCode ?? null,
          suitePassed: false,
          timedOut: report.timedOut ?? false,
          oracleFailed: true,
          oracleFailureReason: report.oracleFailureReason ?? 'Report legacy privo di stdout Pytest verificabile.',
          totalTests: 0,
          passedTests: 0,
          failedTests: 0,
          skippedTests: 0,
          xfailedTests: 0,
          xpassedTests: 0,
          errorTests: 0,
          passRate: 0,
          durationMs: report.durationMs ?? report.executionDurationMs,
          stdout,
          stderr,
          rawStdout: report.rawStdout ?? stdout,
          rawStderr: report.rawStderr ?? stderr
        };
        return {
          ...normalizedIteration,
          verification: { ...iteration.verification, verified: false, testReport: upgradedReport }
        };
      }

      if (parsedSummary.zeroTestsCollected) {
        const upgradedReport: TestExecutionReport = {
          ...report,
          oracleStatus: 'EXECUTION_ERROR',
          exitCode: report.exitCode ?? null,
          suitePassed: false,
          timedOut: report.timedOut ?? false,
          oracleFailed: true,
          oracleFailureReason: report.oracleFailureReason ?? 'Il test runner aveva oracle dichiarati ma non ha raccolto alcun test.',
          totalTests: 0,
          passedTests: 0,
          failedTests: 0,
          skippedTests: 0,
          xfailedTests: 0,
          xpassedTests: 0,
          errorTests: 0,
          passRate: 0,
          durationMs: report.durationMs ?? report.executionDurationMs,
          stdout,
          stderr,
          rawStdout: report.rawStdout ?? stdout,
          rawStderr: report.rawStderr ?? stderr
        };

        return {
          ...normalizedIteration,
          verification: { ...iteration.verification, verified: false, testReport: upgradedReport }
        };
      }

      const exitCode = report.exitCode ?? null;
      const suitePassed = !oracleFailed &&
        exitCode === 0 &&
        parsedSummary.passedTests > 0 &&
        parsedSummary.failedTests === 0 &&
        parsedSummary.skippedTests === 0 &&
        parsedSummary.xfailedTests === 0 &&
        parsedSummary.xpassedTests === 0 &&
        parsedSummary.errorTests === 0 &&
        parsedSummary.passedTests === parsedSummary.totalTests;
      const oracleStatus: OracleStatus = oracleFailed ? 'EXECUTION_ERROR' : suitePassed ? 'PASS' : 'FAIL';
      const upgradedReport: TestExecutionReport = {
        ...report,
        oracleStatus,
        exitCode,
        suitePassed,
        timedOut: report.timedOut ?? false,
        oracleFailed,
        totalTests: parsedSummary.totalTests,
        passedTests: parsedSummary.passedTests,
        failedTests: parsedSummary.failedTests,
        skippedTests: parsedSummary.skippedTests,
        xfailedTests: parsedSummary.xfailedTests,
        xpassedTests: parsedSummary.xpassedTests,
        errorTests: parsedSummary.errorTests,
        passRate: parsedSummary.totalTests > 0 ? parsedSummary.passedTests / parsedSummary.totalTests : 0,
        durationMs: report.durationMs ?? report.executionDurationMs,
        stdout,
        stderr,
        rawStdout: report.rawStdout ?? stdout,
        rawStderr: report.rawStderr ?? stderr
      };
      return {
        ...normalizedIteration,
        verification: {
          ...iteration.verification,
          verified: iteration.verification.verified && suitePassed,
          testReport: upgradedReport
        }
      };
    });
    const finalIterationVerified = iterations.at(-1)?.verification.verified ?? false;
    const legacyStatus = run.session.status;
    let autonomousStatus: AutonomousWorkbenchSessionStatus;
    if (legacyStatus === 'CONVERGED') {
      autonomousStatus = finalIterationVerified ? 'CONVERGED' : 'FAILED';
    } else if (legacyStatus === 'UNRESOLVED' || legacyStatus === 'FAILED' || legacyStatus === 'INFRASTRUCTURE_ERROR') {
      autonomousStatus = legacyStatus;
    } else {
      throw new Error(`Il run legacy ${run.metadata.runId} contiene uno stato non terminale non materializzabile: ${legacyStatus}`);
    }

    const candidateVerified = finalIterationVerified;
    const autonomousRunSucceeded = autonomousStatus === 'CONVERGED' && candidateVerified;

    const upgradedSession:
      WorkbenchSessionState = {
      ...run.session,
      iterations,
      status: autonomousStatus,
      autonomousStatus,
      finalizationStatus:
        run.session.finalizationStatus ??
        'NOT_FINALIZED',
      candidateVerified,
      autonomousRunSucceeded
    };

    const normalizedCumulativeTelemetry =
      this.normalizeTelemetry(
        upgradedSession.cumulativeTelemetry
      );

    const cumulativeTelemetry:
      ComputationalTelemetry = {
      ...normalizedCumulativeTelemetry,

      oracleDurationMs:
        null,

      oracleDurationAvailable:
        false
    };

    const normalizedModelConfig: ExperimentModelConfig = {
      ...run.modelConfig,
      inferenceTimeoutMs: Number.isFinite(run.modelConfig.inferenceTimeoutMs)
        ? run.modelConfig.inferenceTimeoutMs
        : TelemetryStorage.LEGACY_INFERENCE_TIMEOUT_MS
    };
    const session: WorkbenchSessionState = { ...upgradedSession, cumulativeTelemetry };
    return {
      ...run,
      schemaVersion: 1,
      modelConfig: normalizedModelConfig,
      session,
      metadata: this.createMetadata(
        session,
        run.metadata.mode,
        normalizedModelConfig,
        run.metadata.category,
        run.metadata.runId,
        run.metadata.timestamp
      )
    };
  }

  private countPatchLines(diff: string): { addedLines: number; deletedLines: number } {
    let addedLines = 0;
    let deletedLines = 0;
    for (const line of diff.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines += 1;
      if (line.startsWith('-')) deletedLines += 1;
    }
    return { addedLines, deletedLines };
  }

  private aggregateMode(
    runs: readonly RunSummary[]
  ): ModeAggregateMetrics {
    return aggregateAnalyticsMode(runs, this.aggregateLegacyMode(runs));
  }

  private aggregateLegacyMode(
    runs: readonly RunSummary[]
  ): ModeAggregateMetrics {
    const pooledRate = (
      numerator: number,
      denominator: number
    ): number | null =>
      Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0
        ? (numerator / denominator) * 100
        : null;

    const resolvedRuns =
      runs.filter(
        (run) =>
          run.metrics.autonomousRunSucceeded
      );

    const rawConvergenceNumerator =
      resolvedRuns.length;

    const rawConvergenceDenominator =
      runs.length;

    const rawConvergenceRatePct =
      pooledRate(
        rawConvergenceNumerator,
        rawConvergenceDenominator
      );

    const validRuns =
      runs.filter(
        (run) =>
          run.metadata.autonomousStatus ===
          'CONVERGED' ||
          run.metadata.autonomousStatus ===
          'UNRESOLVED'
      );

    const validConvergedRuns =
      validRuns.filter(
        (run) =>
          run.metrics.autonomousRunSucceeded
      );

    const validRunConvergenceNumerator =
      validConvergedRuns.length;

    const validRunConvergenceDenominator =
      validRuns.length;

    const validRunConvergenceRatePct =
      pooledRate(
        validRunConvergenceNumerator,
        validRunConvergenceDenominator
      );

    const invalidRunCount =
      runs.length -
      validRuns.length;

    const distribution = {
      '1': 0,
      '2': 0,
      '3': 0,
      N_MAX: 0
    };

    let convergenceDistributionInvalidRunCount = 0;

    for (const run of runs) {
      const iterations =
        run.metadata.totalIterations;

      if (
        run.metadata.autonomousStatus ===
        'FAILED' ||
        run.metadata.autonomousStatus ===
        'INFRASTRUCTURE_ERROR'
      ) {
        convergenceDistributionInvalidRunCount += 1;
        continue;
      }

      if (
        run.metadata.autonomousStatus ===
        'UNRESOLVED'
      ) {
        distribution.N_MAX += 1;
        continue;
      }

      if (
        !run.metrics.autonomousRunSucceeded
      ) {
        convergenceDistributionInvalidRunCount += 1;
        continue;
      }

      if (iterations <= 1) {
        distribution['1'] += 1;
      } else if (iterations === 2) {
        distribution['2'] += 1;
      } else {
        distribution['3'] += 1;
      }
    }

    const comparableOracleDurationRuns =
      runs.filter(
        (run) =>
          run.metrics.oracleDurationComparable &&
          run.metrics.oracleDurationMs !== null
      );

    const oracleDurationComparableRunCount =
      comparableOracleDurationRuns.length;

    const oracleDurationExcludedLegacyRunCount =
      runs.filter(
        (run) =>
          !run.metrics.oracleDurationComparable
      ).length;

    return {
      runCount:
        runs.length,

      resolvedCount:
        resolvedRuns.length,

      rawConvergenceNumerator,

      rawConvergenceDenominator,

      rawConvergenceRatePct,

      validRunConvergenceNumerator,

      validRunConvergenceDenominator,

      validRunConvergenceRatePct,

      invalidRunCount,

      successRatePct:
        rawConvergenceRatePct,

      averageSuccessfulTokens:
        this.averageNullable(
          resolvedRuns.map(
            (run) =>
              run.metrics.totalTokens
          )
        ),

      averageInferenceDurationMs:
        this.average(
          runs.map(
            (run) =>
              run.metrics.inferenceDurationMs
          )
        ),

      averageOracleDurationMs:
        this.averageNullable(
          comparableOracleDurationRuns.map(
            (run) =>
              run.metrics.oracleDurationMs
          )
        ),

      oracleDurationComparableRunCount,

      oracleDurationExcludedLegacyRunCount,

      averageResidualSastFindings:
        this.average(
          runs.map(
            (run) =>
              run.metrics.residualSastCount
          )
        ),

      averageProcessAddedLines:
        this.average(
          runs.map(
            (run) =>
              run.metrics.processAddedLines
          )
        ),

      averageProcessDeletedLines:
        this.average(
          runs.map(
            (run) =>
              run.metrics.processDeletedLines
          )
        ),

      processUngroundedOldSideLineRatePct:
        pooledGrounding(runs, 'process', 'lines').value,
      processUngroundedHunkRatePct:
        pooledGrounding(runs, 'process', 'hunks').value,

      finalUngroundedOldSideLineRatePct:
        pooledGrounding(runs, 'final', 'lines').value,

      finalUngroundedHunkRatePct:
        pooledGrounding(runs, 'final', 'hunks').value,

      convergenceDistribution:
        distribution,
      convergenceDistributionInvalidRunCount
    };
  }

  private buildPairs(baselineRuns: readonly RunSummary[], multiRuns: readonly RunSummary[]): PairedTaskMetrics[] {
    const latestBaseline =
      this.latestByKey(
        baselineRuns.filter(
          (run) =>
            run.comparability
              .inferenceTimeoutObserved
        )
      );

    const latestMulti =
      this.latestByKey(
        multiRuns.filter(
          (run) =>
            run.comparability
              .inferenceTimeoutObserved
        )
      );
    const pairs: PairedTaskMetrics[] = [];
    for (const [key, baseline] of latestBaseline) {
      const multiAgent = latestMulti.get(key);
      if (!multiAgent) continue;
      const recoveredAfterRefinement = !baseline.metrics.autonomousRunSucceeded &&
        multiAgent.metrics.autonomousRunSucceeded && multiAgent.metadata.totalIterations > 1;
      const pairKey = [
        baseline.fixtureId ?? baseline.metadata.taskId,
        baseline.metadata.category,
        baseline.metadata.modelName,
        baseline.metadata.apiBaseUrl,
        baseline.metadata.seed,
        baseline.metadata.temperature,
        baseline.metadata.topP,
        baseline.metadata.inferenceTimeoutMs
      ].join('|');
      pairs.push({
        pairKey,
        taskId: baseline.metadata.taskId,
        category: baseline.metadata.category,
        modelName: baseline.metadata.modelName,
        baseline,
        multiAgent,
        recoveredAfterRefinement
      });
    }
    return pairs.sort((left, right) => left.taskId.localeCompare(right.taskId));
  }

  private latestByKey(runs: readonly RunSummary[]): Map<string, RunSummary> {
    const latest = new Map<string, RunSummary>();
    for (const run of runs) {
      const key = [
        run.fixtureId ?? run.metadata.taskId,
        run.metadata.category,
        run.metadata.modelName,
        run.metadata.apiBaseUrl,
        run.metadata.seed,
        run.metadata.temperature,
        run.metadata.topP,
        run.metadata.inferenceTimeoutMs
      ].join('\0');
      const current = latest.get(key);
      if (!current || current.metadata.timestamp < run.metadata.timestamp ||
          (current.metadata.timestamp === run.metadata.timestamp && current.metadata.runId < run.metadata.runId)) latest.set(key, run);
    }
    return latest;
  }

  private average(values: readonly (number | null)[]): number | null {
    const observed = values.filter((value): value is number =>
      value !== null && Number.isFinite(value) && value >= 0);
    if (observed.length === 0) return null;
    const result = observed.reduce((total, value) => total + value / observed.length, 0);
    return Number.isFinite(result) ? result : null;
  }

  private averageNullable(values: readonly (number | null)[]): number | null {
    const availableValues = values.filter((value): value is number => value !== null);
    return this.average(availableValues);
  }

}
