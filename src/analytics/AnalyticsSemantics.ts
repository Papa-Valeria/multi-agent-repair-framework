import { measurePatchGrounding } from '../git/UnifiedDiff.js';
import type {
  AnalyticsAggregate, AnalyticsExclusion, AnalyticsMetric, AnalyticsNumericMetric,
  AnalyticsRunView, ExperimentMetadata, ModeAggregateMetrics, RunSummary
} from '../types/analytics.js';
import type { AgentUsage, OracleName, OracleStatus, TestExecutionReport } from '../types/domain.js';
import type { StoredRunV5 } from '../types/experimentV5.js';
import type { PersistedStoredRun } from '../types/storedRun.js';

export const NUMERIC_METRICS: readonly AnalyticsNumericMetric[] = [
  'tokens', 'successfulTokens', 'verifiedTokens', 'promptTokens', 'completionTokens', 'coderTokens', 'reviewerTokens',
  'inferenceDurationMs', 'coderInferenceDurationMs', 'reviewerInferenceDurationMs',
  'oracleDurationMs', 'totalDurationMs', 'orchestrationOverheadMs',
  'semanticIterations', 'technicalAttempts', 'coderInvocations', 'reviewerInvocations',
  'candidates', 'appliedCandidates', 'residualSastCount',
  'processAddedLines', 'processDeletedLines', 'finalAddedLines', 'finalDeletedLines',
  'processCodeChurnLines', 'finalCodeChurnLines'
];
const ORACLES: readonly OracleName[] = ['APPLICABILITY', 'BUILD_SYNTAX', 'SEMGREP', 'FUNCTIONAL_TEST'];
const terminal = new Set(['CONVERGED', 'UNRESOLVED', 'FAILED', 'INFRASTRUCTURE_ERROR']);
const finite = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const observed = (value: number | null | undefined): number | null => finite(value) ? value : null;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const eligibleResult = (status: OracleStatus | undefined) => status === 'PASS' || status === 'FAIL';

export function analyticsTargetSources(run: PersistedStoredRun): Readonly<Record<string, string>> | null {
  if (run.schemaVersion !== 5) return run.targetSources;
  const manifest = run.fixtureSnapshot.manifest;
  if (!isRecord(manifest) || !isRecord(manifest.targetSources)) {
    return null;
  }
  const sources: Record<string, string> = {};
  for (const [file, contents] of Object.entries(manifest.targetSources)) {
    if (typeof contents !== 'string') return null;
    sources[file] = contents;
  }
  return sources;
}

const tokens = (usage: AgentUsage): number | null =>
  usage.tokenUsageAvailable && finite(usage.promptTokens) && finite(usage.completionTokens)
    ? observed(usage.promptTokens + usage.completionTokens) : null;

export function v5AnalyticsMetadata(run: StoredRunV5): ExperimentMetadata {
  const session = run.session;
  const telemetry = session.cumulativeTelemetry;
  const config = run.experimentProfile.modelConfig;
  return {
    ...config, ...run.metadata,
    apiBaseUrl: config.baseUrl,
    autonomousStatus: run.metadata.status,
    finalizationStatus: session.finalizationStatus,
    candidateVerified: session.candidateVerified,
    autonomousRunSucceeded: session.autonomousRunSucceeded,
    totalIterations: run.semanticIterations.length,
    totalTokens: tokens(telemetry),
    tokenUsageAvailable: telemetry.tokenUsageAvailable,
    totalDurationMs: telemetry.totalDurationMs,
    inferenceDurationMs: telemetry.inferenceDurationMs,
    oracleDurationMs: telemetry.oracleDurationAvailable ? telemetry.oracleDurationMs : null,
    orchestrationOverheadMs: telemetry.orchestrationOverheadMs,
    orchestrationOverheadBasis: 'NODE_PROCESS_CPU',
    isHumanAugmented: session.isHumanAugmented === true,
    resolutionVerified: session.autonomousRunSucceeded
  };
}

const sumObserved = (values: readonly (number | null)[]): number | null =>
  values.every(finite) ? observed(values.reduce<number>((sum, value) => sum + value, 0)) : null;

function roleUsage(usages: readonly AgentUsage[]) {
  return {
    prompt: sumObserved(usages.map((usage) => usage.tokenUsageAvailable ? observed(usage.promptTokens) : null)),
    completion: sumObserved(usages.map((usage) => usage.tokenUsageAvailable ? observed(usage.completionTokens) : null)),
    tokens: sumObserved(usages.map(tokens)),
    duration: sumObserved(usages.map((usage) => observed(usage.inferenceDurationMs))),
    observedInvocations: usages.filter((usage) => tokens(usage) !== null).length,
    unavailableInvocations: usages.filter((usage) => tokens(usage) === null).length
  };
}

export function normalizeAnalyticsSummary(run: PersistedStoredRun, summary: RunSummary): RunSummary {
  const telemetry = run.session.cumulativeTelemetry;
  const current = run.schemaVersion !== 1;
  const v5 = run.schemaVersion === 5;
  const finalSemantic = v5 ? run.semanticIterations.at(-1) : undefined;
  const finalResults = v5 ? finalSemantic?.oracleObservations : run.session.iterations.at(-1)?.verification.oracleResults;
  const test = finalResults?.find((result) => result.oracle === 'FUNCTIONAL_TEST');
  const sast = finalResults?.find((result) => result.oracle === 'SEMGREP');
  const legacyReport = run.session.iterations.at(-1)?.verification.testReport;
  const testEvidence = test?.evidence;
  const report: TestExecutionReport | undefined = !v5 ? legacyReport
    : testEvidence && 'report' in testEvidence ? testEvidence.report : undefined;
  const testAvailable = eligibleResult(report?.oracleStatus);
  const sastEvidence = sast?.evidence;
  const findings = eligibleResult(sast?.status) && sastEvidence && 'findings' in sastEvidence
    ? sastEvidence.findings : null;
  let quality = {
    ...summary.metrics,
    totalTests: testAvailable && report ? report.totalTests : null,
    passedTests: testAvailable && report ? report.passedTests : null,
    failedTests: testAvailable && report ? report.failedTests : null,
    skippedTests: testAvailable && report ? report.skippedTests : null,
    xfailedTests: testAvailable && report ? report.xfailedTests : null,
    xpassedTests: testAvailable && report ? report.xpassedTests : null,
    errorTests: testAvailable && report ? report.errorTests : null,
    testPassRatePct: testAvailable && report && report.totalTests > 0 ? report.passRate * 100 : null,
    residualSastCount: findings === null ? null : findings.length,
    sastErrors: findings === null ? null : findings.filter((finding) => finding.severity === 'ERROR').length,
    sastWarnings: findings === null ? null : findings.filter((finding) => finding.severity === 'WARNING').length,
    inferenceDurationMs: observed(telemetry.inferenceDurationMs)
  };
  const applicability = v5
    ? run.technicalGateObservations === undefined
      ? run.candidates.map((candidate) => candidate.applicability.status)
      : run.technicalGateObservations.flatMap((gate) => gate.result ? [gate.result.status] : [])
    : run.session.iterations.filter((iteration) => iteration.patchDiff.trim().length > 0)
      .map((iteration) => iteration.isApplicable ? 'PASS' : 'FAIL');
  const modes = v5 ? (run.technicalGateObservations ?? []).flatMap((gate) =>
    gate.result && eligibleResult(gate.result.status) ? [gate.result.evidence.applyMode] : [])
    : run.session.iterations.filter((iteration) => iteration.patchDiff.trim().length > 0).map((iteration) => iteration.applyMode);
  quality.allPatchesApplicable = applicability.includes('FAIL') ? false
    : applicability.length > 0 && applicability.every((status) => status === 'PASS') ? true : null;
  quality.fuzzyFallbackUsed = modes.length === 0 ? null : modes.includes('FUZZY');
  const coder = v5 ? roleUsage(run.coderInvocations.filter((call) => call.invocationObserved).map((call) => call.usage)) : null;
  const reviewer = v5 ? roleUsage(run.reviewerInvocations.map((call) => call.usage)) : null;
  if (v5 && coder && reviewer) {
    const sources = analyticsTargetSources(run);
    const provenances = [
      ...run.candidates.map((candidate) => candidate.patch),
      ...run.technicalAttempts.flatMap((attempt) => attempt.patch ? [attempt.patch] : [])
    ];
    const diffs = provenances.map((patch) => patch.normalizedPatch ?? patch.rawPatch);
    const finalPatch = run.candidates.find((candidate) =>
      candidate.candidateOrdinal === finalSemantic?.candidateOrdinal)?.patch.appliedPatch ?? '';
    const grounding = (patches: readonly string[]) => sources === null
      ? { hunks: null, ungroundedHunks: null, oldSideLines: null, ungroundedLines: null }
      : patches.reduce((sum, patch) => {
      const item = measurePatchGrounding(patch, sources);
      return { hunks: sum.hunks + item.hunks, ungroundedHunks: sum.ungroundedHunks + item.ungroundedHunks,
        oldSideLines: sum.oldSideLines + item.oldSideLines, ungroundedLines: sum.ungroundedLines + item.ungroundedLines };
    }, { hunks: 0, ungroundedHunks: 0, oldSideLines: 0, ungroundedLines: 0 });
    const churn = (patches: readonly string[]) => patches.reduce((sum, patch) => {
      const lines = patch.split('\n');
      return { added: sum.added + lines.filter((line) => line.startsWith('+') && !line.startsWith('+++')).length,
        deleted: sum.deleted + lines.filter((line) => line.startsWith('-') && !line.startsWith('---')).length };
    }, { added: 0, deleted: 0 });
    const process = churn(diffs);
    const final = churn([finalPatch]);
    const processGrounding = grounding(diffs);
    const finalGrounding = grounding([finalPatch]);
    quality = {
      ...quality, processPatchGrounding: processGrounding, finalPatchGrounding: finalGrounding,
      processUngroundedOldSideLineRatePct: ratio(processGrounding.ungroundedLines, processGrounding.oldSideLines),
      processUngroundedHunkRatePct: ratio(processGrounding.ungroundedHunks, processGrounding.hunks),
      finalUngroundedOldSideLineRatePct: ratio(finalGrounding.ungroundedLines, finalGrounding.oldSideLines),
      finalUngroundedHunkRatePct: ratio(finalGrounding.ungroundedHunks, finalGrounding.hunks),
      processAddedLines: process.added, processDeletedLines: process.deleted,
      finalAddedLines: final.added, finalDeletedLines: final.deleted,
      promptTokens: sumObserved([coder.prompt, reviewer.prompt]),
      completionTokens: sumObserved([coder.completion, reviewer.completion]),
      totalTokens: sumObserved([coder.tokens, reviewer.tokens]),
      tokenUsageAvailable: coder.tokens !== null && reviewer.tokens !== null,
      coderPromptTokens: coder.prompt, coderCompletionTokens: coder.completion,
      coderTokenUsageAvailable: coder.tokens !== null,
      reviewerPromptTokens: reviewer.prompt, reviewerCompletionTokens: reviewer.completion,
      reviewerTokenUsageAvailable: reviewer.tokens !== null,
      inferenceDurationMs: sumObserved([coder.duration, reviewer.duration])
    };
  }
  const metrics: Record<AnalyticsNumericMetric, number | null> = {
    tokens: quality.tokenUsageAvailable ? quality.totalTokens : null,
    successfulTokens: summary.metadata.autonomousRunSucceeded && quality.tokenUsageAvailable ? quality.totalTokens : null,
    verifiedTokens: quality.candidateVerified && quality.tokenUsageAvailable ? quality.totalTokens : null,
    promptTokens: quality.tokenUsageAvailable ? quality.promptTokens : null,
    completionTokens: quality.tokenUsageAvailable ? quality.completionTokens : null,
    coderTokens: quality.coderTokenUsageAvailable
      ? sumObserved([quality.coderPromptTokens, quality.coderCompletionTokens]) : null,
    reviewerTokens: quality.reviewerTokenUsageAvailable
      ? sumObserved([quality.reviewerPromptTokens, quality.reviewerCompletionTokens]) : null,
    inferenceDurationMs: quality.inferenceDurationMs,
    coderInferenceDurationMs: coder ? coder.duration : current ? observed(telemetry.agentUsage?.CODER.inferenceDurationMs) : null,
    reviewerInferenceDurationMs: reviewer ? reviewer.duration : current ? observed(telemetry.agentUsage?.REVIEWER.inferenceDurationMs) : null,
    oracleDurationMs: quality.oracleDurationComparable ? observed(quality.oracleDurationMs) : null,
    totalDurationMs: observed(telemetry.totalDurationMs),
    orchestrationOverheadMs: observed(telemetry.orchestrationOverheadMs),
    semanticIterations: v5 ? run.semanticIterations.length : null,
    technicalAttempts: v5 ? run.technicalAttempts.length : null,
    coderInvocations: v5 ? run.coderInvocations.filter((call) => call.invocationObserved).length : null,
    reviewerInvocations: v5 ? run.reviewerInvocations.length : null,
    candidates: v5 ? run.candidates.length : null,
    appliedCandidates: v5 ? run.candidates.filter((candidate) => candidate.patch.appliedPatch !== null).length : null,
    residualSastCount: quality.residualSastCount,
    processAddedLines: quality.processAddedLines, processDeletedLines: quality.processDeletedLines,
    finalAddedLines: quality.finalAddedLines, finalDeletedLines: quality.finalDeletedLines,
    processCodeChurnLines: quality.processAddedLines + quality.processDeletedLines,
    finalCodeChurnLines: quality.finalAddedLines + quality.finalDeletedLines
  };
  const allOracles = v5
    ? [
      ...run.semanticIterations.flatMap((iteration) => iteration.oracleObservations)
        .filter((observation) => observation.oracle !== 'APPLICABILITY' || run.technicalGateObservations === undefined),
      ...(run.technicalGateObservations ?? []).flatMap((gate) => gate.result ? [gate.result] : [])
    ]
    : run.session.iterations.flatMap((iteration) => iteration.verification.oracleResults ?? []);
  const coverage: AnalyticsRunView['buildCoverage'][number][] = v5
    ? run.semanticIterations.flatMap((iteration) => iteration.oracleObservations
      .filter((observation) => observation.oracle === 'BUILD_SYNTAX' && observation.status !== 'BLOCKED')
      .map((observation) => {
        const evidence = observation.buildEvidence?.coverage;
        if (evidence?.status === 'OBSERVED') return evidence.requiredFiles.every(
          (file) => evidence.manifest.files.includes(file)) ? 'COMPLETE' as const : 'INCOMPLETE' as const;
        const legacy = observation.buildCoverage;
        if (legacy?.status === 'OBSERVED') return legacy.requiredFiles.every(
          (file) => legacy.coveredFiles.includes(file)) ? 'COMPLETE' as const : 'INCOMPLETE' as const;
        return 'UNAVAILABLE' as const;
      })) : [];
  const metadata = summary.metadata;
  const analytics: AnalyticsRunView = {
    comparability: run.schemaVersion === 1 ? 'UNKNOWN'
      : summary.comparability.inferenceTimeoutObserved && summary.comparability.agentUsageObserved ? 'COMPARABLE' : 'NOT_COMPARABLE',
    autonomousSuccess: terminal.has(metadata.autonomousStatus)
      ? metadata.autonomousStatus === 'CONVERGED' && metadata.autonomousRunSucceeded : null,
    humanAugmented: run.schemaVersion === 1 ? null : metadata.isHumanAugmented,
    failureCategory: run.session.failure?.category ?? null,
    terminationReason: run.session.terminationReason ?? null,
    metrics, oracles: allOracles.map((item) => ({ oracle: item.oracle, status: item.status })),
    buildCoverage: coverage,
    tokenObservations: {
      CODER: { observedInvocations: coder?.observedInvocations ?? null, unavailableInvocations: coder?.unavailableInvocations ?? null },
      REVIEWER: { observedInvocations: reviewer?.observedInvocations ?? null, unavailableInvocations: reviewer?.unavailableInvocations ?? null }
    }
  };
  return { ...summary, schemaVersion: run.schemaVersion, analytics,
    metadata: v5 ? { ...summary.metadata, totalTokens: quality.totalTokens,
      tokenUsageAvailable: quality.tokenUsageAvailable } : summary.metadata,
    metrics: { ...quality, testCounts: { total: quality.totalTests, passed: quality.passedTests, failed: quality.failedTests,
      skipped: quality.skippedTests, xfailed: quality.xfailedTests, xpassed: quality.xpassedTests, errors: quality.errorTests } } };
}

export function ratio(numerator: number | null, denominator: number | null): number | null {
  return finite(numerator) && finite(denominator) && denominator > 0 && numerator <= denominator
    ? (numerator / denominator) * 100 : null;
}

function ledger(population: number, observations: readonly (number | AnalyticsExclusion)[], percentage = false): AnalyticsMetric {
  const exclusions: Record<AnalyticsExclusion, number> = {
    UNAVAILABLE: 0, NOT_COMPARABLE: 0, LEGACY_UNKNOWN: 0, INVALID_FOR_METRIC: 0, NOT_ELIGIBLE: 0
  };
  const values: number[] = [];
  for (const value of observations) {
    if (typeof value !== 'number') exclusions[value] += 1;
    else if (!finite(value)) exclusions.INVALID_FOR_METRIC += 1;
    else values.push(value);
  }
  values.sort((left, right) => left - right);
  let numerator = values.reduce((sum, value) => sum + value, 0);
  let denominator = values.length;
  if (!Number.isFinite(numerator)) {
    exclusions.INVALID_FOR_METRIC += denominator;
    denominator = 0;
    numerator = 0;
  }
  return { population, included: denominator, excluded: population - denominator, numerator, denominator,
    value: denominator === 0 ? null : percentage ? ratio(numerator, denominator) : numerator / denominator,
    exclusions };
}

export function aggregateAnalytics(runs: readonly RunSummary[], comparative = false): AnalyticsAggregate {
  const excluded = (run: RunSummary): AnalyticsExclusion | null => {
    if (!comparative) return null;
    if (run.analytics?.comparability === 'COMPARABLE') return null;
    return run.analytics?.comparability === 'NOT_COMPARABLE' ? 'NOT_COMPARABLE' : 'LEGACY_UNKNOWN';
  };
  const fallbackMetric = (run: RunSummary, name: AnalyticsNumericMetric): number | null => {
    switch (name) {
      case 'tokens':
      case 'successfulTokens':
      case 'verifiedTokens': return run.metrics.tokenUsageAvailable ? run.metrics.totalTokens : null;
      case 'inferenceDurationMs': return run.metrics.inferenceDurationMs;
      case 'oracleDurationMs': return run.metrics.oracleDurationComparable ? run.metrics.oracleDurationMs : null;
      case 'residualSastCount': return run.metrics.residualSastCount;
      default: return null;
    }
  };
  const value = (run: RunSummary, name: AnalyticsNumericMetric) =>
    run.analytics ? run.analytics.metrics[name] : fallbackMetric(run, name);
  const missing = (run: RunSummary, name: AnalyticsNumericMetric): AnalyticsExclusion =>
    (run.schemaVersion === 1 && (name === 'oracleDurationMs' || name.startsWith('coder') || name.startsWith('reviewer'))) ||
    (run.schemaVersion !== 5 && ['semanticIterations', 'technicalAttempts', 'coderInvocations',
      'reviewerInvocations', 'candidates', 'appliedCandidates'].includes(name)) ? 'LEGACY_UNKNOWN' : 'UNAVAILABLE';
  const metrics = Object.fromEntries(NUMERIC_METRICS.map((name) => [name, ledger(runs.length, runs.map((run) => {
    const exclusion = excluded(run);
    if (exclusion) return exclusion;
    if (name === 'successfulTokens' && !run.metrics.autonomousRunSucceeded ||
        name === 'verifiedTokens' && !run.metrics.candidateVerified) return 'NOT_ELIGIBLE';
    return value(run, name) ?? missing(run, name);
  }))])) as Record<AnalyticsNumericMetric, AnalyticsMetric>;
  const successValue = (run: RunSummary) => run.analytics ? run.analytics.autonomousSuccess
    : terminal.has(run.metadata.autonomousStatus) ? run.metrics.autonomousRunSucceeded : null;
  const autonomousSuccess = ledger(runs.length, runs.map((run) =>
    excluded(run) ?? (successValue(run) === null ? 'NOT_ELIGIBLE' : Number(successValue(run)))), true);
  const humanValue = (run: RunSummary) => run.analytics ? run.analytics.humanAugmented : null;
  const humanAugmented = ledger(runs.length, runs.map((run) =>
    excluded(run) ?? (humanValue(run) === null ? 'LEGACY_UNKNOWN' : Number(humanValue(run)))), true);
  const approvedHumanAugmented = ledger(runs.length, runs.map((run) =>
    excluded(run) ?? (run.metadata.finalizationStatus !== 'APPROVED' ? 'NOT_ELIGIBLE'
      : humanValue(run) === null ? 'LEGACY_UNKNOWN' : Number(humanValue(run)))), true);
  const oracles = Object.fromEntries(ORACLES.map((oracle) => {
    const entries = runs.flatMap((run) => (run.analytics?.oracles ?? [])
      .filter((observation) => observation.oracle === oracle).map((observation) => ({ run, observation })));
    const states: Record<OracleStatus, number> = { PASS: 0, FAIL: 0, NOT_AVAILABLE: 0, EXECUTION_ERROR: 0, BLOCKED: 0 };
    for (const { observation } of entries) states[observation.status] += 1;
    return [oracle, { states, passRate: ledger(entries.length, entries.map(({ run, observation }) =>
      excluded(run) ?? (eligibleResult(observation.status) ? Number(observation.status === 'PASS') : 'NOT_ELIGIBLE')), true) }];
  })) as AnalyticsAggregate['oracles'];
  const buildCoverage = { UNAVAILABLE: 0, COMPLETE: 0, INCOMPLETE: 0 };
  const failures: Record<string, number> = {};
  for (const run of runs) {
    for (const coverage of run.analytics?.buildCoverage ?? []) buildCoverage[coverage] += 1;
    const category = run.analytics?.failureCategory;
    if (category) failures[category] = (failures[category] ?? 0) + 1;
  }
  return {
    totalRuns: runs.length, eligibleRuns: autonomousSuccess.denominator,
    autonomousSuccessCount: autonomousSuccess.numerator,
    autonomousFailureCount: autonomousSuccess.denominator - autonomousSuccess.numerator,
    humanAugmentedCount: humanAugmented.numerator,
    autonomousFailureNotFinalizedCount: runs.filter((run) => excluded(run) === null &&
      successValue(run) === false && run.metadata.finalizationStatus === 'NOT_FINALIZED').length,
    autonomousFailureHumanAugmentedCount: runs.filter((run) => excluded(run) === null && successValue(run) === false && humanValue(run) === true).length,
    finalizationRejectedCount: runs.filter((run) => excluded(run) === null && run.metadata.finalizationStatus === 'REJECTED').length,
    comparableCount: runs.filter((run) => run.analytics?.comparability === 'COMPARABLE').length,
    notComparableCount: runs.filter((run) => run.analytics?.comparability === 'NOT_COMPARABLE').length,
    unknownComparabilityCount: runs.filter((run) => !run.analytics || run.analytics.comparability === 'UNKNOWN').length,
    autonomousSuccess, humanAugmented, approvedHumanAugmented, metrics, oracles, buildCoverage,
    grounding: {
      processLines: pooledGrounding(runs, 'process', 'lines', comparative),
      processHunks: pooledGrounding(runs, 'process', 'hunks', comparative),
      finalLines: pooledGrounding(runs, 'final', 'lines', comparative),
      finalHunks: pooledGrounding(runs, 'final', 'hunks', comparative)
    },
    failureBreakdown: Object.fromEntries(Object.entries(failures).sort(([left], [right]) => left.localeCompare(right)))
  };
}

export function aggregateAnalyticsMode(runs: readonly RunSummary[], legacy: ModeAggregateMetrics): ModeAggregateMetrics {
  const analytics = aggregateAnalytics(runs);
  return { ...legacy, analytics, successRatePct: analytics.autonomousSuccess.value,
    averageSuccessfulTokens: analytics.metrics.successfulTokens.value,
    averageInferenceDurationMs: analytics.metrics.inferenceDurationMs.value,
    averageOracleDurationMs: analytics.metrics.oracleDurationMs.value,
    averageResidualSastFindings: analytics.metrics.residualSastCount.value,
    processUngroundedOldSideLineRatePct: analytics.grounding.processLines.value,
    processUngroundedHunkRatePct: analytics.grounding.processHunks.value,
    finalUngroundedOldSideLineRatePct: analytics.grounding.finalLines.value,
    finalUngroundedHunkRatePct: analytics.grounding.finalHunks.value };
}

export function pooledGrounding(
  runs: readonly RunSummary[], scope: 'process' | 'final', unit: 'lines' | 'hunks', comparative = false
): AnalyticsMetric {
  const exclusions: Record<AnalyticsExclusion, number> = {
    UNAVAILABLE: 0, NOT_COMPARABLE: 0, LEGACY_UNKNOWN: 0, INVALID_FOR_METRIC: 0, NOT_ELIGIBLE: 0
  };
  const pairs: [number, number][] = [];
  for (const run of runs) {
    if (comparative && run.analytics?.comparability !== 'COMPARABLE') {
      exclusions[run.analytics?.comparability === 'NOT_COMPARABLE' ? 'NOT_COMPARABLE' : 'LEGACY_UNKNOWN'] += 1;
      continue;
    }
    const counts = scope === 'process' ? run.metrics.processPatchGrounding : run.metrics.finalPatchGrounding;
    const numerator = unit === 'lines' ? counts.ungroundedLines : counts.ungroundedHunks;
    const denominator = unit === 'lines' ? counts.oldSideLines : counts.hunks;
    if (numerator === null || denominator === null) exclusions.UNAVAILABLE += 1;
    else if (!finite(numerator) || !finite(denominator) || numerator > denominator) exclusions.INVALID_FOR_METRIC += 1;
    else pairs.push([numerator, denominator]);
  }
  pairs.sort(([left, leftDenominator], [right, rightDenominator]) => left - right || leftDenominator - rightDenominator);
  let numerator = pairs.reduce((sum, [count]) => sum + count, 0);
  let denominator = pairs.reduce((sum, [, count]) => sum + count, 0);
  let included = pairs.length;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) {
    exclusions.INVALID_FOR_METRIC += included;
    included = 0;
    numerator = 0;
    denominator = 0;
  }
  return { population: runs.length, included, excluded: runs.length - included,
    numerator, denominator, value: ratio(numerator, denominator), exclusions };
}
