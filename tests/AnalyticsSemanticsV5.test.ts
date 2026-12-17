import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  aggregateAnalytics, aggregateAnalyticsMode, normalizeAnalyticsSummary, NUMERIC_METRICS, ratio
} from '../src/analytics/AnalyticsSemantics.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import type {
  AnalyticsNumericMetric, AnalyticsRunView, ModeAggregateMetrics, RunSummary
} from '../src/types/analytics.js';
import type { OracleStatus, WorkbenchSessionState } from '../src/types/domain.js';
import type { StoredRunV5 } from '../src/types/experimentV5.js';
import {
  createPlannedExecution, fastify, repairPatch, reviewerResponse, type PlannedExecution
} from './helpers/PlannedV5Execution.js';

jest.setTimeout(180_000);

function analysis(run: RunSummary): AnalyticsRunView {
  if (!run.analytics) throw new Error('Expected the version-aware analytics view.');
  return run.analytics;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

describe('Phase 9 analytics semantics through validated V1-V5 artifacts', () => {
  let success: RunSummary;
  let failure: RunSummary;
  let human: RunSummary;
  let flapping: RunSummary;
  let created: RunSummary;
  let oldV5: RunSummary;
  let buildUnavailable: RunSummary;
  let successfulArtifact: StoredRunV5;
  let legacy: RunSummary[];
  let modeTemplate: ModeAggregateMetrics;
  let latestLegacy: RunSummary | null;
  let live: PlannedExecution | undefined;

  const capture = async (runtime: PlannedExecution, task: string) => {
    const response = await runtime.execute(task);
    expect(response.statusCode).toBe(200);
    const id = response.json<WorkbenchSessionState>().runId!;
    const summary = (await runtime.storage.listRuns()).find((run) => run.metadata.runId === id);
    if (!summary) throw new Error('Canonical V5 must be included in analytics history.');
    return summary;
  };

  beforeAll(async () => {
    await fastify.ready();
    try {
      live = await createPlannedExecution();
      success = await capture(live, 'analytics-success');
      const artifact = await live.storage.getRun(success.metadata.runId);
      if (artifact?.schemaVersion !== 5) throw new Error('Expected real V5.');
      successfulArtifact = artifact;
      const report = await live.storage.getAggregatedMetrics();
      expect(report.totalRuns).toBe(1);
      expect(report.analytics?.totalRuns).toBe(1);
      expect(report.comparison?.v5Pairing).toBe('DEFERRED_PHASE_13');
      expect(report.pairedTasks).toEqual([]);
      modeTemplate = report.modes.BASELINE;
      const context = live.inputs[0]!.context;
      const legacyTelemetry = (telemetry: WorkbenchSessionState['cumulativeTelemetry']) => ({
        ...telemetry, promptTokens: null, completionTokens: null, tokenUsageAvailable: false
      });
      const legacySession = { ...artifact.session,
        cumulativeTelemetry: legacyTelemetry(artifact.session.cumulativeTelemetry),
        iterations: artifact.session.iterations.map((iteration) => ({
          ...iteration, telemetry: legacyTelemetry(iteration.telemetry)
        })) };
      const legacyId = await live.storage.saveLegacyRun(
        legacySession, context.mode, context.modelConfig, context.category,
        context.experimentProfile, context.targetSources, context.testSources
      );
      const historical = await live.storage.getRun(legacyId);
      if (historical?.schemaVersion !== 4) throw new Error('Expected explicit legacy fixture.');
      const { experimentProfile, testSources: _sources, ...base } = historical;
      for (const version of [1, 2, 3]) {
        await fs.writeFile(path.join(live.artifacts, `legacy-${version}.json`), JSON.stringify({
          ...base, schemaVersion: version, ...(version === 1 ? {} : { experimentProfile })
        }, (key, value: unknown) => version === 1 && key === 'oracleStatus' ? undefined : value));
      }
      legacy = (await live.storage.listRuns()).filter((run) => run.schemaVersion !== 5);
      expect(legacy.map((run) => run.schemaVersion).sort()).toEqual([1, 2, 3, 4]);
      const pre8c = {
        ...artifact, observationVersion: undefined, technicalGateObservations: undefined,
        semanticIterations: artifact.semanticIterations.map((iteration) => ({
          ...iteration, oracleObservations: iteration.oracleObservations.map((observation) => {
            if (observation.oracle !== 'BUILD_SYNTAX') return observation;
            const coverage = observation.buildEvidence?.coverage;
            if (coverage?.status !== 'OBSERVED') throw new Error('Expected observed Build fixture.');
            return { ...observation, buildCoverage: { status: 'OBSERVED', proof: 'FILE_MANIFEST',
              coveredFiles: coverage.manifest.files, requiredFiles: coverage.requiredFiles,
              manifestHash: coverage.manifestHash } };
          })
        }))
      };
      const oldDirectory = await fs.mkdtemp(path.join(live.root, 'pre8c-'));
      const oldBytes = JSON.stringify(pre8c, (key, value: unknown) => key === 'buildEvidence' ? undefined : value);
      const oldFile = path.join(oldDirectory, `${artifact.metadata.runId}.json`);
      await fs.writeFile(oldFile, oldBytes);
      const oldStorage = new TelemetryStorage(oldDirectory);
      oldV5 = (await oldStorage.listRuns())[0]!;
      expect(await fs.readFile(oldFile, 'utf8')).toBe(oldBytes);
      live.payload.buildOracleConfig.args = ['-e', 'console.log("Command PASS without a coverage report")'];
      live.remaining.push(repairPatch());
      buildUnavailable = await capture(live, 'analytics-build-no-coverage');
      const global = await live.storage.getAggregatedMetrics();
      const filtered = await live.storage.getAggregatedMetrics({ mode: 'MULTI_AGENT' });
      expect(global.totalRuns).toBe(6);
      expect(global.analytics?.totalRuns).toBe(6);
      expect(filtered.totalRuns).toBe(0);
      expect(global).toEqual(await live.storage.getAggregatedMetrics());
      const paths = await fs.readdir(live.artifacts);
      const bytes = await Promise.all(paths.map((file) => fs.readFile(path.join(live!.artifacts, file), 'utf8')));
      await live.storage.listRuns();
      await live.storage.getAggregatedMetrics();
      expect(await Promise.all(paths.map((file) => fs.readFile(path.join(live!.artifacts, file), 'utf8')))).toEqual(bytes);
      const replicaFiles = ['replica-a.json', 'replica-b.json'];
      const replicas = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
        .map((runId) => JSON.stringify({ ...historical,
          metadata: { ...historical.metadata, runId, mode: 'MULTI_AGENT' },
          session: { ...historical.session, runId } }));
      for (let index = 0; index < replicas.length; index += 1) {
        await fs.writeFile(path.join(live.artifacts, replicaFiles[index]!), replicas[index]!);
      }
      const firstOrder = await live.storage.getAggregatedMetrics();
      latestLegacy = (await live.storage.compareTask(historical.metadata.taskId)).multiAgent;
      for (let index = 0; index < replicas.length; index += 1) {
        await fs.writeFile(path.join(live.artifacts, replicaFiles[index]!), replicas[replicas.length - 1 - index]!);
      }
      expect(await live.storage.getAggregatedMetrics()).toEqual(firstOrder);
      expect((await live.storage.compareTask(historical.metadata.taskId)).multiAgent).toEqual(latestLegacy);
      expect(firstOrder.totalRuns).toBe(8);
      await live.cleanup(); live = undefined;

      live = await createPlannedExecution({ completions: ['no extractable patch'], tokensAvailable: false });
      failure = await capture(live, 'analytics-human');
      const approval = await fastify.inject({ method: 'POST', url: '/api/tasks/analytics-human/approve',
        payload: { repoPath: live.repository, overrideDiff: `${repairPatch()}\n` } });
      expect(approval.statusCode).toBe(200);
      human = (await live.storage.listRuns())[0]!;
      await live.cleanup(); live = undefined;

      live = await createPlannedExecution({ mode: 'MULTI_AGENT', maxIterations: 3, maxTechnicalAttempts: 3,
        completions: [repairPatch('null'), reviewerResponse, repairPatch('null'), repairPatch('null')] });
      flapping = await capture(live, 'analytics-flapping');
      await live.cleanup(); live = undefined;

      live = await createPlannedExecution({ category: 'CREATE' });
      created = await capture(live, 'analytics-create');
    } finally {
      await live?.cleanup(); live = undefined;
    }
  });
  afterAll(async () => { await fastify.close(); });

  const measured = (values: Partial<Record<AnalyticsNumericMetric, number | null>>, base?: RunSummary): RunSummary => {
    const source = base ?? success;
    return { ...source, analytics: { ...analysis(source), metrics: { ...analysis(source).metrics, ...values } } };
  };

  it('returns unavailable rates and averages for a zero-run population', () => {
    const aggregate = aggregateAnalytics([]);
    expect(aggregate.totalRuns).toBe(0);
    expect(aggregate.autonomousSuccess).toMatchObject({ numerator: 0, denominator: 0, value: null });
    for (const metric of Object.values(aggregate.metrics)) expect(metric.value).toBeNull();
    expect(aggregateAnalyticsMode([], modeTemplate).successRatePct).toBeNull();
  });
  it('counts an autonomous success using an eligible denominator', () => {
    expect(aggregateAnalytics([success]).autonomousSuccess).toMatchObject({ numerator: 1, denominator: 1, value: 100 });
  });
  it('counts an autonomous failure as eligible, not missing or excluded', () => {
    expect(aggregateAnalytics([failure])).toMatchObject({ totalRuns: 1, eligibleRuns: 1,
      autonomousSuccessCount: 0, autonomousFailureCount: 1 });
  });
  it('distinguishes zero percent from unavailable success rate', () => {
    expect(aggregateAnalytics([failure, flapping]).autonomousSuccess).toMatchObject({ numerator: 0, denominator: 2, value: 0 });
    expect(aggregateAnalytics([]).autonomousSuccess.value).toBeNull();
  });
  it('does not retroactively turn failed autonomy into success after human finalization', () => {
    const before = aggregateAnalytics([failure]);
    const after = aggregateAnalytics([human]);
    expect(after.autonomousSuccess).toEqual(before.autonomousSuccess);
    expect(after.humanAugmentedCount).toBe(1);
    expect(after.autonomousFailureHumanAugmentedCount).toBe(1);
    expect(before.autonomousFailureNotFinalizedCount).toBe(1);
    expect(after.autonomousSuccessCount).toBe(0);
  });
  it('keeps finalization-rejected counts independent from autonomy', () => {
    const rejected = { ...failure, metadata: { ...failure.metadata, finalizationStatus: 'REJECTED' as const } };
    expect(aggregateAnalytics([rejected])).toMatchObject({ finalizationRejectedCount: 1, autonomousSuccessCount: 0 });
  });

  it.each(NUMERIC_METRICS)('uses observed zero and metric-specific availability for %s', (metric) => {
    const left = measured({ [metric]: 0 });
    const right = measured({ [metric]: 10 });
    const unavailable = measured({ [metric]: null });
    const result = aggregateAnalytics([left, right, unavailable]).metrics[metric];
    expect(result).toMatchObject({ population: 3, included: 2, excluded: 1, numerator: 10, denominator: 2, value: 5 });
    expect(result.exclusions.UNAVAILABLE).toBe(1);
    expect(aggregateAnalytics([unavailable]).metrics[metric].value).toBeNull();
    expect(aggregateAnalytics([unavailable, right]).metrics[metric].value).toBe(10);
  });

  it('uses semantic records, technical attempts and invocation records as different sources', () => {
    expect(analysis(flapping).metrics).toMatchObject({
      semanticIterations: 1, technicalAttempts: 3, coderInvocations: 3,
      reviewerInvocations: 1, candidates: 3, appliedCandidates: 1
    });
    expect(analysis(failure).metrics).toMatchObject({
      semanticIterations: 0, technicalAttempts: 1, coderInvocations: 1, reviewerInvocations: 0, candidates: 0
    });
  });
  it('averages semantic iterations separately from technical attempts', () => {
    const result = aggregateAnalytics([success, flapping]);
    expect(result.metrics.semanticIterations.value).toBe(1);
    expect(result.metrics.technicalAttempts.value).toBe(2);
  });
  it('preserves actual observed-zero Coder tokens and separately known no-Reviewer cost', () => {
    expect(analysis(success).metrics).toMatchObject({ coderTokens: 0, reviewerTokens: 0, tokens: 0 });
    expect(analysis(success).tokenObservations.CODER).toEqual({ observedInvocations: 1, unavailableInvocations: 0 });
    expect(analysis(success).tokenObservations.REVIEWER).toEqual({ observedInvocations: 0, unavailableInvocations: 0 });
  });
  it('does not add unavailable agent token usage to available usage as zero', () => {
    expect(analysis(failure).metrics).toMatchObject({ coderTokens: null, reviewerTokens: 0, tokens: null });
    expect(analysis(failure).tokenObservations.CODER).toEqual({ observedInvocations: 0, unavailableInvocations: 1 });
    const result = aggregateAnalytics([measured({ coderTokens: null, reviewerTokens: 10, tokens: null })]);
    expect(result.metrics.tokens.denominator).toBe(0);
    expect(result.metrics.coderTokens.value).toBeNull();
    expect(result.metrics.reviewerTokens.value).toBe(10);
  });
  it.each<OracleStatus>(['PASS', 'FAIL', 'NOT_AVAILABLE', 'EXECUTION_ERROR', 'BLOCKED'])(
    'preserves Oracle state %s without collapsing it into a failure', (status) => {
      const run = { ...success, analytics: { ...analysis(success), oracles: [{ oracle: 'SEMGREP' as const, status }] } };
      const oracle = aggregateAnalytics([run]).oracles.SEMGREP;
      expect(oracle.states[status]).toBe(1);
      expect(oracle.passRate.denominator).toBe(status === 'PASS' || status === 'FAIL' ? 1 : 0);
      expect(oracle.passRate.value).toBe(status === 'PASS' ? 100 : status === 'FAIL' ? 0 : null);
    }
  );
  it('uses only PASS and FAIL observations in Oracle pass-rate denominators', () => {
    const run = { ...success, analytics: { ...analysis(success), oracles: [
      { oracle: 'BUILD_SYNTAX' as const, status: 'PASS' as const },
      { oracle: 'BUILD_SYNTAX' as const, status: 'FAIL' as const },
      { oracle: 'BUILD_SYNTAX' as const, status: 'NOT_AVAILABLE' as const },
      { oracle: 'BUILD_SYNTAX' as const, status: 'BLOCKED' as const },
      { oracle: 'BUILD_SYNTAX' as const, status: 'EXECUTION_ERROR' as const }
    ] } };
    expect(aggregateAnalytics([run]).oracles.BUILD_SYNTAX.passRate).toMatchObject({
      population: 5, included: 2, excluded: 3, numerator: 1, denominator: 2, value: 50
    });
  });
  it('does not double-count semantic applicability and technical-gate evidence', () => {
    expect(aggregateAnalytics([success]).oracles.APPLICABILITY.states.PASS).toBe(1);
    expect(aggregateAnalytics([flapping]).oracles.APPLICABILITY.states.PASS).toBe(3);
  });
  it('does not deduce complete coverage from a real Build command PASS', () => {
    const result = aggregateAnalytics([buildUnavailable]);
    expect(result.oracles.BUILD_SYNTAX.states.PASS).toBe(1);
    expect(result.buildCoverage).toEqual({ COMPLETE: 0, INCOMPLETE: 0, UNAVAILABLE: 1 });
    expect(aggregateAnalytics([success]).buildCoverage.COMPLETE).toBe(1);
  });
  it('does not exclude CREATE or invent a CREATE failure category', () => {
    expect(aggregateAnalytics([created])).toMatchObject({ eligibleRuns: 1, autonomousSuccessCount: 1, failureBreakdown: {} });
  });
  it.each([1, 2, 3, 4])('preserves V%i observations without inventing precise V5 counters', (version) => {
    const run = legacy.find((candidate) => candidate.schemaVersion === version)!;
    const view = analysis(run);
    expect(view.metrics.technicalAttempts).toBeNull();
    expect(view.metrics.semanticIterations).toBeNull();
    expect(view.metrics.coderInvocations).toBeNull();
    expect(view.metrics.reviewerInvocations).toBeNull();
    expect(aggregateAnalytics([run]).metrics.technicalAttempts.exclusions.LEGACY_UNKNOWN).toBe(1);
    expect(view.comparability).toBe(version === 1 ? 'UNKNOWN' : 'COMPARABLE');
    expect(view.metrics.inferenceDurationMs).not.toBeNull();
    expect(run.metrics.testPassRatePct).toBe(100);
  });
  it('does not invent V1 human augmentation, per-agent usage or comparable Oracle duration', () => {
    const view = analysis(legacy.find((run) => run.schemaVersion === 1)!);
    expect(view.humanAugmented).toBeNull();
    expect(view.metrics.coderTokens).toBeNull();
    expect(view.metrics.reviewerTokens).toBeNull();
    expect(view.metrics.oracleDurationMs).toBeNull();
  });
  it('supports valid pre-8C V5 independently from missing amended fields', () => {
    expect(oldV5.schemaVersion).toBe(5);
    expect(analysis(oldV5).metrics.technicalAttempts).toBe(1);
    expect(aggregateAnalytics([oldV5]).buildCoverage.COMPLETE).toBe(1);
    expect(analysis(oldV5).metrics.inferenceDurationMs).not.toBeNull();
  });
  it('supports 8C V5 without 8D human fields and 8D human provenance', () => {
    expect(analysis(success).humanAugmented).toBe(false);
    expect(analysis(human).humanAugmented).toBe(true);
    expect(analysis(human).metrics.candidates).toBe(0);
  });
  it('excludes unknown comparability only from comparative statistics', () => {
    const run = legacy.find((candidate) => candidate.schemaVersion === 1)!;
    expect(aggregateAnalytics([run]).metrics.inferenceDurationMs.denominator).toBe(1);
    expect(aggregateAnalytics([run], true).metrics.inferenceDurationMs).toMatchObject({
      population: 1, denominator: 0, exclusions: { LEGACY_UNKNOWN: 1 }
    });
  });
  it('keeps explicitly non-comparable observations descriptive, not comparative', () => {
    const run = { ...success, analytics: { ...analysis(success), comparability: 'NOT_COMPARABLE' as const } };
    expect(aggregateAnalytics([run]).metrics.tokens.denominator).toBe(1);
    expect(aggregateAnalytics([run], true).metrics.tokens.exclusions.NOT_COMPARABLE).toBe(1);
  });
  it('counts a run with unknown autonomous result without treating it as failed', () => {
    const run = { ...success, analytics: { ...analysis(success), autonomousSuccess: null } };
    expect(aggregateAnalytics([run])).toMatchObject({ totalRuns: 1, eligibleRuns: 0, autonomousFailureCount: 0 });
  });
  it.each([-1, NaN, Infinity, -Infinity])('excludes invalid numeric observation %s explicitly', (value) => {
    const result = aggregateAnalytics([measured({ tokens: value })]).metrics.tokens;
    expect(result.value).toBeNull();
    expect(result.exclusions.INVALID_FOR_METRIC).toBe(1);
  });
  it('does not overflow finite observations into Infinity', () => {
    const run = measured({ tokens: Number.MAX_VALUE });
    const result = aggregateAnalytics([run, run]).metrics.tokens;
    expect(result.value).toBeNull();
    expect(result.exclusions.INVALID_FOR_METRIC).toBe(2);
  });
  it('keeps unavailable test/SAST results null rather than zero', () => {
    expect(failure.metrics.totalTests).toBeNull();
    expect(failure.metrics.residualSastCount).toBeNull();
    expect(failure.metrics.allPatchesApplicable).toBeNull();
    expect(failure.metrics.fuzzyFallbackUsed).toBeNull();
    expect(oldV5.metrics.fuzzyFallbackUsed).toBeNull();
    expect(success.metrics.fuzzyFallbackUsed).toBe(false);
  });
  it('preserves the structured frozen failure category and termination reason', () => {
    expect(analysis(flapping).failureCategory).toBe('REFINEMENT_STAGNATION');
    expect(analysis(flapping).terminationReason).toContain('REFINEMENT_STAGNATION');
    expect(aggregateAnalytics([flapping]).failureBreakdown).toEqual({ REFINEMENT_STAGNATION: 1 });
  });
  it('keeps Baseline and Multi-Agent independent with different availability denominators', () => {
    const baseline = aggregateAnalyticsMode([measured({ oracleDurationMs: null })], modeTemplate);
    const multi = aggregateAnalyticsMode([measured({ oracleDurationMs: 0 }, flapping)], modeTemplate);
    expect(baseline.analytics?.totalRuns).toBe(1);
    expect(baseline.averageOracleDurationMs).toBeNull();
    expect(multi.averageOracleDurationMs).toBe(0);
    expect(multi.analytics?.metrics.oracleDurationMs.denominator).toBe(1);
  });
  it('retains all real replica rows in raw counts instead of applying latestByKey', () => {
    const rows = ['replica-a', 'replica-b'].map((runId) => ({ ...success, metadata: { ...success.metadata, runId } }));
    expect(aggregateAnalytics(rows).totalRuns).toBe(2);
    expect(aggregateAnalytics(rows).autonomousSuccess.denominator).toBe(2);
  });
  it('selects the same latest legacy convenience pair on timestamp ties, without pairing V5', () => {
    expect(latestLegacy?.metadata.runId).toBe('22222222-2222-4222-8222-222222222222');
    expect(latestLegacy?.schemaVersion).toBe(4);
  });
  it('does not mutate deep-frozen artifact inputs or summary inputs', () => {
    const artifact = deepFreeze(structuredClone(successfulArtifact));
    const frozen = deepFreeze(structuredClone(success));
    const before = structuredClone(artifact);
    expect(() => normalizeAnalyticsSummary(artifact, frozen)).not.toThrow();
    expect(artifact).toEqual(before);
    expect(() => aggregateAnalytics([frozen])).not.toThrow();
  });
  it('is deterministic and input-order independent', () => {
    const rows = [success, human, flapping, created, oldV5, ...legacy];
    expect(aggregateAnalytics(rows)).toEqual(aggregateAnalytics(rows));
    expect(aggregateAnalytics(rows)).toEqual(aggregateAnalytics([...rows].reverse()));
  });
  it('exposes a consistent numerator, denominator and exclusion ledger for every metric', () => {
    const aggregate = aggregateAnalytics([success, failure, human, flapping, ...legacy]);
    const metrics = [aggregate.autonomousSuccess, aggregate.humanAugmented, ...Object.values(aggregate.metrics),
      ...Object.values(aggregate.grounding), ...Object.values(aggregate.oracles).map((oracle) => oracle.passRate)];
    for (const metric of metrics) {
      expect(metric.included + metric.excluded).toBe(metric.population);
      expect(Object.values(metric.exclusions).reduce((sum, count) => sum + count, 0)).toBe(metric.excluded);
      expect(metric.numerator).toBeGreaterThanOrEqual(0);
      expect(metric.denominator).toBeGreaterThanOrEqual(0);
      if (metric.value !== null) expect(Number.isFinite(metric.value)).toBe(true);
    }
  });
  it('guards empty, invalid and impossible percentage denominators', () => {
    expect(ratio(0, 0)).toBeNull();
    expect(ratio(0, 2)).toBe(0);
    expect(ratio(2, 1)).toBeNull();
    expect(ratio(NaN, 1)).toBeNull();
    expect(ratio(1, Infinity)).toBeNull();
  });
});
