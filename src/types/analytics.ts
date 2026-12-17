import type {
  FunctionalTestOracleConfig,
  OracleName,
  OracleStatus,
  WorkbenchSessionState
} from './domain.js';

import type {
  BuildOracleConfig
} from '../inference/BuildOracleConfig.js';

export type ExperimentMode = 'BASELINE' | 'MULTI_AGENT';
export type ExperimentCategory = 'REPAIR' | 'CREATE';
export const ANALYTICS_RUNTIMES = ['PYTHON_PYTEST', 'JAVA_JUNIT', 'UNKNOWN'] as const;
export type AnalyticsRuntime = typeof ANALYTICS_RUNTIMES[number];
export function isAnalyticsRuntime(value: unknown): value is AnalyticsRuntime {
  return ANALYTICS_RUNTIMES.some((runtime) => runtime === value);
}

export interface ExperimentModelConfig {
  readonly baseUrl: string;
  readonly modelName: string;
  readonly seed: number;
  readonly temperature: number;
  readonly topP: number;
  readonly inferenceTimeoutMs: number;
}

export interface ExperimentSemgrepConfig {
  readonly command: string;
  readonly timeoutMs: number;
  readonly envAllowList: readonly string[];
}

export interface ExperimentLimits {
  readonly maxIterations: number;
  readonly maxTechnicalAttempts: number;
}

export interface ExperimentFixtureIdentity {
  readonly id: string;
  readonly taskId: string;
  readonly category: ExperimentCategory;
  readonly targetFiles: readonly string[];
  readonly testFiles: readonly string[];
}

export interface ExperimentFixtureIdentityV3
  extends ExperimentFixtureIdentity {
  readonly issueSpec: string;
}

export interface ExperimentProfile {
  readonly oracleProfileId: string;
  readonly promptProfileId: string;
  readonly semgrepProfileId: string;
  readonly buildOracleConfig: BuildOracleConfig;
  readonly functionalTestOracleConfig: FunctionalTestOracleConfig;
  readonly semgrepConfig: ExperimentSemgrepConfig;
  readonly modelConfig: ExperimentModelConfig;
  readonly limits: ExperimentLimits;
  readonly fixture: ExperimentFixtureIdentity;
}

export interface ExperimentProfileV3
  extends Omit<
    ExperimentProfile,
    'fixture'
  > {
  readonly fixture:
  ExperimentFixtureIdentityV3;
}

export interface ExperimentMetadata {
  readonly runId: string;
  readonly taskId: string;
  readonly category: ExperimentCategory;
  readonly mode: ExperimentMode;
  readonly apiBaseUrl: string;
  readonly modelName: string;
  readonly seed: number;
  readonly temperature: number;
  readonly topP: number;
  readonly inferenceTimeoutMs: number;
  readonly timestamp: string;
  readonly status: WorkbenchSessionState['status'];
  readonly autonomousStatus: NonNullable<WorkbenchSessionState['autonomousStatus']>;
  readonly finalizationStatus: WorkbenchSessionState['finalizationStatus'];
  readonly candidateVerified: boolean;
  readonly autonomousRunSucceeded: boolean;
  readonly totalIterations: number;
  readonly totalTokens: number | null;
  readonly tokenUsageAvailable: boolean;
  readonly totalDurationMs: number;
  readonly inferenceDurationMs: number;
  readonly oracleDurationMs: number | null;
  readonly orchestrationOverheadMs: number;
  readonly orchestrationOverheadBasis: 'NODE_PROCESS_CPU';
  readonly isHumanAugmented: boolean;
  readonly resolutionVerified: boolean;
}

interface StoredRunArtifact {
  readonly metadata: ExperimentMetadata;
  readonly modelConfig: ExperimentModelConfig;
  readonly session: WorkbenchSessionState;
  readonly targetSources: Readonly<Record<string, string>>;
}

export interface StoredRunV1 extends StoredRunArtifact {
  readonly schemaVersion: 1;
}

export interface StoredRunV2 extends StoredRunArtifact {
  readonly schemaVersion: 2;
  readonly experimentProfile: ExperimentProfile;
}

export interface StoredRunV3
  extends StoredRunArtifact {
  readonly schemaVersion: 3;
  readonly experimentProfile: ExperimentProfileV3;
}

export interface StoredRunV4
  extends StoredRunArtifact {
  readonly schemaVersion: 4;
  readonly experimentProfile: ExperimentProfileV3;
  readonly testSources: Readonly<Record<string, string>>;
}

export type StoredRun =
  | StoredRunV1
  | StoredRunV2
  | StoredRunV3
  | StoredRunV4;

export interface PatchGroundingCounts {
  readonly hunks: number | null;
  readonly ungroundedHunks: number | null;
  readonly oldSideLines: number | null;
  readonly ungroundedLines: number | null;
}

export interface RunQualityMetrics {
  readonly candidateVerified: boolean;
  readonly autonomousRunSucceeded: boolean;
  readonly resolutionVerified: boolean;
  readonly testPassRatePct: number | null;
  readonly testCounts: {
    readonly total: number | null;
    readonly passed: number | null;
    readonly failed: number | null;
    readonly skipped: number | null;
    readonly xfailed: number | null;
    readonly xpassed: number | null;
    readonly errors: number | null;
  };
  readonly totalTests: number | null;
  readonly passedTests: number | null;
  readonly failedTests: number | null;
  readonly skippedTests: number | null;
  readonly xfailedTests: number | null;
  readonly xpassedTests: number | null;
  readonly errorTests: number | null;
  readonly residualSastCount: number | null;
  readonly sastErrors: number | null;
  readonly sastWarnings: number | null;
  readonly allPatchesApplicable: boolean | null;
  readonly fuzzyFallbackUsed: boolean | null;
  readonly processPatchGrounding: PatchGroundingCounts;
  readonly processUngroundedOldSideLineRatePct: number | null;
  readonly processUngroundedHunkRatePct: number | null;
  readonly finalPatchGrounding: PatchGroundingCounts;
  readonly finalUngroundedOldSideLineRatePct: number | null;
  readonly finalUngroundedHunkRatePct: number | null;
  readonly patchFlappingDetected: boolean;
  readonly processAddedLines: number;
  readonly processDeletedLines: number;
  readonly finalAddedLines: number;
  readonly finalDeletedLines: number;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly tokenUsageAvailable: boolean;
  readonly coderPromptTokens: number | null;
  readonly coderCompletionTokens: number | null;
  readonly coderTokenUsageAvailable: boolean;
  readonly reviewerPromptTokens: number | null;
  readonly reviewerCompletionTokens: number | null;
  readonly reviewerTokenUsageAvailable: boolean;
  readonly totalTokens: number | null;
  readonly inferenceDurationMs: number | null;
  readonly oracleDurationMs: number | null;
  readonly oracleDurationComparable: boolean;
}

export interface RunComparability {
  readonly inferenceTimeoutObserved: boolean;
  readonly agentUsageObserved: boolean;
}

export interface RunSummary {
  readonly schemaVersion?: 1 | 2 | 3 | 4 | 5;
  readonly runtime?: AnalyticsRuntime;
  readonly analytics?: AnalyticsRunView;
  readonly metadata: ExperimentMetadata;
  readonly fixtureId: string | null;
  readonly comparability: RunComparability;
  readonly metrics: RunQualityMetrics;
}

export interface ModeAggregateMetrics {
  readonly analytics?: AnalyticsAggregate;
  readonly runCount: number;
  readonly resolvedCount: number;
  readonly rawConvergenceNumerator: number;
  readonly rawConvergenceDenominator: number;
  readonly rawConvergenceRatePct: number | null;
  readonly validRunConvergenceNumerator: number;
  readonly validRunConvergenceDenominator: number;
  readonly validRunConvergenceRatePct: number | null;
  readonly invalidRunCount: number;
  readonly successRatePct: number | null;
  readonly averageSuccessfulTokens: number | null;
  readonly averageInferenceDurationMs: number | null;
  readonly averageOracleDurationMs: number | null;
  readonly oracleDurationComparableRunCount: number;
  readonly oracleDurationExcludedLegacyRunCount: number;
  readonly averageResidualSastFindings: number | null;
  readonly averageProcessAddedLines: number | null;
  readonly averageProcessDeletedLines: number | null;
  readonly processUngroundedOldSideLineRatePct: number | null;
  readonly processUngroundedHunkRatePct: number | null;
  readonly finalUngroundedOldSideLineRatePct: number | null;
  readonly finalUngroundedHunkRatePct: number | null;
  readonly convergenceDistribution: Readonly<Record<'1' | '2' | '3' | 'N_MAX', number>>;
  readonly convergenceDistributionInvalidRunCount: number;
}

export interface PairedTaskMetrics {
  readonly pairKey: string;
  readonly taskId: string;
  readonly category: ExperimentCategory;
  readonly modelName: string;
  readonly baseline: RunSummary;
  readonly multiAgent: RunSummary;
  readonly recoveredAfterRefinement: boolean;
}

export interface AggregatedMetricsReport {
  readonly authoritativePairing?: import('../analytics/PairedAnalytics.js').AuthoritativePairingReport;
  readonly legacyPairingKind?: 'LEGACY_HEURISTIC';
  readonly generatedAt: string | null;
  readonly analytics?: AnalyticsAggregate;
  readonly comparison?: {
    readonly kind: 'UNPAIRED';
    // Frozen unpaired-response compatibility marker; authoritativePairing is a separate view.
    readonly v5Pairing: 'DEFERRED_PHASE_13';
    readonly modes: Readonly<Record<ExperimentMode, AnalyticsAggregate>>;
  };
  readonly totalRuns: number;
  readonly modes: Readonly<Record<ExperimentMode, ModeAggregateMetrics>>;
  readonly autonomousRecoveryRatePct: number | null;
  readonly autonomousRecoveryEligiblePairs: number;
  readonly autonomousRecoveryInfrastructureExcludedPairs: number;
  readonly autonomousRecoveryOtherFailureExcludedPairs: number;
  readonly baselineFailuresInPairs: number;
  readonly averageTokensPerVerifiedRun: number | null;
  readonly averageOracleDurationMs: number | null;
  readonly oracleDurationComparableRunCount: number;
  readonly oracleDurationExcludedLegacyRunCount: number;
  readonly averageProcessCodeChurnLines: number | null;
  readonly averageFinalCodeChurnLines: number | null;
  readonly pairedTasks: readonly PairedTaskMetrics[];
  readonly humanOverrideRatePct: number | null;
}

export interface RunHistoryFilters {
  readonly mode?: ExperimentMode;
  readonly category?: ExperimentCategory;
  readonly modelName?: string;
  readonly runtime?: AnalyticsRuntime;
}

export type AnalyticsExclusion = 'UNAVAILABLE' | 'NOT_COMPARABLE' | 'LEGACY_UNKNOWN' | 'INVALID_FOR_METRIC' | 'NOT_ELIGIBLE';
export type AnalyticsNumericMetric =
  | 'tokens' | 'successfulTokens' | 'verifiedTokens' | 'promptTokens' | 'completionTokens' | 'coderTokens' | 'reviewerTokens'
  | 'inferenceDurationMs' | 'coderInferenceDurationMs' | 'reviewerInferenceDurationMs'
  | 'oracleDurationMs' | 'totalDurationMs' | 'orchestrationOverheadMs'
  | 'semanticIterations' | 'technicalAttempts' | 'coderInvocations' | 'reviewerInvocations'
  | 'candidates' | 'appliedCandidates' | 'residualSastCount'
  | 'processAddedLines' | 'processDeletedLines' | 'finalAddedLines' | 'finalDeletedLines'
  | 'processCodeChurnLines' | 'finalCodeChurnLines';

export interface AnalyticsMetric {
  readonly population: number;
  readonly included: number;
  readonly excluded: number;
  readonly numerator: number;
  readonly denominator: number;
  readonly value: number | null;
  readonly exclusions: Readonly<Record<AnalyticsExclusion, number>>;
}

export interface AnalyticsOracleObservation {
  readonly oracle: OracleName;
  readonly status: OracleStatus;
}

export interface AnalyticsRunView {
  readonly comparability: 'COMPARABLE' | 'NOT_COMPARABLE' | 'UNKNOWN';
  readonly autonomousSuccess: boolean | null;
  readonly humanAugmented: boolean | null;
  readonly failureCategory: string | null;
  readonly terminationReason: string | null;
  readonly metrics: Readonly<Record<AnalyticsNumericMetric, number | null>>;
  readonly oracles: readonly AnalyticsOracleObservation[];
  readonly buildCoverage: readonly ('UNAVAILABLE' | 'COMPLETE' | 'INCOMPLETE')[];
  readonly tokenObservations: Readonly<Record<'CODER' | 'REVIEWER', {
    readonly observedInvocations: number | null;
    readonly unavailableInvocations: number | null;
  }>>;
}

export interface AnalyticsAggregate {
  readonly totalRuns: number;
  readonly eligibleRuns: number;
  readonly autonomousSuccessCount: number;
  readonly autonomousFailureCount: number;
  readonly humanAugmentedCount: number;
  readonly autonomousFailureNotFinalizedCount: number;
  readonly autonomousFailureHumanAugmentedCount: number;
  readonly finalizationRejectedCount: number;
  readonly comparableCount: number;
  readonly notComparableCount: number;
  readonly unknownComparabilityCount: number;
  readonly autonomousSuccess: AnalyticsMetric;
  readonly humanAugmented: AnalyticsMetric;
  readonly approvedHumanAugmented: AnalyticsMetric;
  readonly metrics: Readonly<Record<AnalyticsNumericMetric, AnalyticsMetric>>;
  readonly grounding: Readonly<Record<'processLines' | 'processHunks' | 'finalLines' | 'finalHunks', AnalyticsMetric>>;
  readonly oracles: Readonly<Record<OracleName, {
    readonly states: Readonly<Record<OracleStatus, number>>;
    readonly passRate: AnalyticsMetric;
  }>>;
  readonly buildCoverage: Readonly<Record<'UNAVAILABLE' | 'COMPLETE' | 'INCOMPLETE', number>>;
  readonly failureBreakdown: Readonly<Record<string, number>>;
}
