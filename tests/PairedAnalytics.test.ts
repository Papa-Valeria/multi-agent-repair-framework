import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildAuthoritativePairs } from '../src/analytics/AuthoritativePairing.js';
import { aggregateAnalytics, NUMERIC_METRICS } from '../src/analytics/AnalyticsSemantics.js';
import { aggregateAuthoritativePairing, pairedOracleOutcome, type PairingInput } from '../src/analytics/PairedAnalytics.js';
import { parseStoredRunV5 } from '../src/telemetry/ArtifactPersistenceInvariants.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import type { AnalyticsNumericMetric, AnalyticsRunView, ExperimentMode } from '../src/types/analytics.js';
import type { OracleStatus } from '../src/types/domain.js';
import { CONFIG_FINGERPRINT_V1, type StoredRunV5 } from '../src/types/experimentV5.js';
import { AuthoritativePairingDisplay, formatPairedDifference } from '../client/src/components/AuthoritativePairingDisplay.js';
import { createPairedV5Execution, type PairedV5Execution } from './helpers/PairedV5Execution.js';
import { fastify } from './helpers/PlannedV5Execution.js';

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

describe('Phase 13 block-aware paired analytics', () => {
  let fixture: PairedV5Execution;
  const views = new Map<string, AnalyticsRunView>();
  const evidence: Record<string, unknown> = {};
  const normalized = (run: StoredRunV5): PairingInput => {
    const analytics = views.get(run.metadata.runId);
    if (!analytics) throw new Error('Missing real normalized view.');
    return { run, analytics };
  };
  const control = (mode: ExperimentMode, replicate: string,
    metrics: Partial<Record<AnalyticsNumericMetric, number | null>> = {},
    options: { experiment?: string; block?: string; success?: boolean | null; comparable?: boolean; verified?: boolean } = {}): PairingInput => {
    const source = fixture.pair.find((run) => run.metadata.mode === (options.verified ? 'MULTI_AGENT' : mode))!;
    const id = randomUUID();
    const run = parseStoredRunV5({ ...source, metadata: { ...source.metadata, mode, runId: id },
      session: { ...source.session, runId: id },
      replication: { experimentId: options.experiment ?? 'controlled-experiment', blockId: options.block ?? 'controlled-block',
        replicateId: replicate, treatmentOrder: mode === 'BASELINE' ? 1 : 2 } });
    const analytics = normalized(source).analytics;
    return { run, analytics: { ...analytics,
      comparability: options.comparable === false ? 'NOT_COMPARABLE' : analytics.comparability,
      autonomousSuccess: options.success === undefined ? analytics.autonomousSuccess : options.success,
      metrics: { ...analytics.metrics, ...metrics } } };
  };
  const metric = (report: ReturnType<typeof aggregateAuthoritativePairing>, name: AnalyticsNumericMetric) => {
    const row = report.numeric.find((item) => item.metric === name);
    if (!row) throw new Error('Missing paired numeric ledger.');
    return row;
  };

  beforeAll(async () => {
    await fastify.ready();
    fixture = await createPairedV5Execution();
    for (const summary of await fixture.runtime.storage.listRuns()) {
      if (!summary.analytics) throw new Error('Missing normalized runtime analytics.');
      views.set(summary.metadata.runId, summary.analytics);
    }
  }, 120_000);
  afterAll(async () => {
    try {
      const directory = process.env.PHASE13_EVIDENCE_DIR;
      if (directory) {
        await fs.mkdir(directory, { recursive: true });
        const text = JSON.stringify(evidence, null, 2);
        expect(text).not.toMatch(/[A-Z]:[\\/]+Users[\\/]+|Bearer\s+[A-Za-z0-9._-]+/i);
        await fs.writeFile(path.join(directory, 'phase13-pairing-evidence.json'), text + '\n');
      }
    } finally {
      if (fixture) await fixture.runtime.cleanup();
      await fastify.close();
    }
  });

  it('distinguishes one/two complete pairs from both incomplete treatment states and accounts for every run', () => {
    const inputs = [control('BASELINE', 'one'), control('MULTI_AGENT', 'one'),
      control('BASELINE', 'two'), control('MULTI_AGENT', 'two'),
      control('BASELINE', 'only-b'), control('MULTI_AGENT', 'only-m')];
    const report = aggregateAuthoritativePairing(inputs);
    expect(report.ledger).toMatchObject({ totalV5Runs: 6, candidateGroups: 4, completePairs: 2,
      states: { COMPLETE: { runs: 4, groups: 2 }, BASELINE_ONLY: { runs: 1, groups: 1 }, MULTI_AGENT_ONLY: { runs: 1, groups: 1 } } });
    expect(Object.values(report.ledger.states).reduce((sum, state) => sum + state.runs, 0)).toBe(inputs.length);
  });

  it.each(['BASELINE', 'MULTI_AGENT'] as const)('rejects duplicate %s without first/latest/timestamp selection', (mode) => {
    const inputs = [control('BASELINE', 'duplicate'), control('MULTI_AGENT', 'duplicate'), control(mode, 'duplicate')];
    const report = aggregateAuthoritativePairing(inputs);
    expect(report.ledger.totalV5Runs).toBe(3);
    expect(report.pairs[0]!.completeness).toBe('DUPLICATE_TREATMENT');
    expect(report.pairs[0]!.exclusionReasons).toContain('DUPLICATE_TREATMENT');
    expect(report.autonomous.denominator).toBe(0);
    expect(metric(report, 'tokens')).toMatchObject({ denominator: 0, meanDelta: null });
  });

  it('does not silently deduplicate repeated input references or duplicate run IDs across groups', () => {
    const b = control('BASELINE', 'duplicate-reference');
    const m = control('MULTI_AGENT', 'duplicate-reference');
    const other = { ...b, run: parseStoredRunV5({ ...b.run, replication: { ...b.run.replication, replicateId: 'other' } }) };
    for (const inputs of [[b, b, m], [b, m, other]]) {
      const report = aggregateAuthoritativePairing(inputs);
      expect(report.ledger.totalV5Runs).toBe(3);
      expect(report.pairs.every((pair) => pair.exclusionReasons.includes('DUPLICATE_RUN_ID'))).toBe(true);
      expect(report.autonomous.denominator).toBe(0);
    }
  });

  it.each(['experiment', 'block'] as const)('keeps %s boundaries despite otherwise identical task, fixture and replica', (field) => {
    const inputs = [control('BASELINE', 'same'), control('MULTI_AGENT', 'same', {}, { [field]: 'other' })];
    expect(aggregateAuthoritativePairing(inputs).ledger.completePairs).toBe(0);
    expect(aggregateAuthoritativePairing(inputs).ledger.candidateGroups).toBe(2);
  });

  it('does not infer replica numbering from input order', () => {
    const inputs = [control('BASELINE', 'replica-a'), control('MULTI_AGENT', 'replica-b')];
    expect(aggregateAuthoritativePairing(inputs).ledger.completePairs).toBe(0);
  });

  it('rejects equal treatment order while preserving original order metadata and per-block balance', () => {
    const b = control('BASELINE', 'order');
    const m = control('MULTI_AGENT', 'order');
    const invalid = { ...m, run: parseStoredRunV5({ ...m.run, replication: { ...m.run.replication, treatmentOrder: 1 } }) };
    const report = aggregateAuthoritativePairing([b, invalid]);
    expect(report.pairs[0]).toMatchObject({ completeness: 'IDENTITY_MISMATCH', exclusionReasons: ['TREATMENT_ORDER_CONFLICT'] });
    expect(report.blocks[0]!.treatmentOrders).toEqual({ 'BASELINE:1': 1, 'MULTI_AGENT:1': 1 });
    expect(() => parseStoredRunV5({ ...b.run, replication: { ...b.run.replication, treatmentOrder: 0 } })).toThrow();
    expect(() => buildAuthoritativePairs([{ ...b.run, replication: { ...b.run.replication, treatmentOrder: 0 } }])).toThrow();
  });

  it('rejects fixture and task mismatches and separates complete identity from configuration comparability', () => {
    const b = control('BASELINE', 'mismatch');
    const m = control('MULTI_AGENT', 'mismatch');
    const fixtureVersion = '2';
    const payload = { ...m.run.experimentProfile.configFingerprintPayload, fixtureVersion };
    const changedFixture = parseStoredRunV5({ ...m.run,
      fixtureSnapshot: { ...m.run.fixtureSnapshot, fixtureVersion },
      experimentProfile: { ...m.run.experimentProfile,
        fixture: { ...m.run.experimentProfile.fixture, fixtureVersion },
        configFingerprintPayload: payload, configFingerprint: CONFIG_FINGERPRINT_V1(payload) } });
    expect(buildAuthoritativePairs([b.run, changedFixture])[0]!.exclusionReasons).toContain('FIXTURE_MISMATCH');
    const task = 'another-task';
    const changedTask = parseStoredRunV5({ ...m.run, metadata: { ...m.run.metadata, taskId: task },
      session: { ...m.run.session, taskId: task },
      experimentProfile: { ...m.run.experimentProfile, fixture: { ...m.run.experimentProfile.fixture, taskId: task } } });
    expect(buildAuthoritativePairs([b.run, changedTask])[0]!.exclusionReasons).toContain('TASK_MISMATCH');
    const modelConfig = { ...m.run.experimentProfile.modelConfig, temperature: 0.5 };
    const configPayload = { ...m.run.experimentProfile.configFingerprintPayload, modelConfig };
    const changedConfig = parseStoredRunV5({ ...m.run, experimentProfile: { ...m.run.experimentProfile, modelConfig,
      configFingerprintPayload: configPayload, configFingerprint: CONFIG_FINGERPRINT_V1(configPayload) } });
    const report = aggregateAuthoritativePairing([b, { ...m, run: changedConfig }]);
    expect(report.pairs[0]).toMatchObject({ completeness: 'COMPLETE', comparability: 'NON_COMPARABLE',
      exclusionReasons: ['CONFIG_MISMATCH'] });
    expect(report.ledger.completePairs).toBe(1);
    expect(report.ledger.nonComparablePairs).toBe(1);
    expect(metric(report, 'tokens').denominator).toBe(0);
  });

  it('rejects unsupported artifact modes at the frozen validation boundary', () => {
    expect(() => parseStoredRunV5({ ...fixture.pair[0], metadata: { ...fixture.pair[0]!.metadata, mode: 'THIRD' } })).toThrow();
  });

  it('uses the mean of within-pair differences, never a difference of unpaired population means', () => {
    const inputs = [control('BASELINE', 'p1', { tokens: 0 }), control('MULTI_AGENT', 'p1', { tokens: 10 }),
      control('BASELINE', 'p2', { tokens: 100 }), control('MULTI_AGENT', 'p2', { tokens: 50 }),
      control('BASELINE', 'unpaired', { tokens: 1000 })];
    const report = aggregateAuthoritativePairing(inputs);
    expect(metric(report, 'tokens')).toMatchObject({ denominator: 2, meanDelta: -20, excluded: 1 });
    expect(report.pairs.flatMap((pair) => pair.numeric.filter((row) => row.metric === 'tokens' && row.delta !== null).map((row) => row.delta))).toEqual([10, -50]);
    const unpairedDifference = (10 + 50) / 2 - (0 + 100 + 1000) / 3;
    expect(unpairedDifference).not.toBe(-20);
    evidence.controlledMean = { declaredControlledViews: true, paired: metric(report, 'tokens'), unpairedDifference };
  });

  it.each(NUMERIC_METRICS)('preserves observed zero, unavailable and signed direction for %s', (name) => {
    const inputs = [control('BASELINE', 'positive', { [name]: 0 }, { success: true, verified: true }),
      control('MULTI_AGENT', 'positive', { [name]: 10 }, { success: true, verified: true }),
      control('BASELINE', 'negative', { [name]: 10 }, { success: true, verified: true }),
      control('MULTI_AGENT', 'negative', { [name]: 0 }, { success: true, verified: true }),
      control('BASELINE', 'missing', { [name]: 5 }, { success: true, verified: true }),
      control('MULTI_AGENT', 'missing', { [name]: null }, { success: true, verified: true })];
    const report = aggregateAuthoritativePairing(inputs);
    expect(metric(report, name)).toMatchObject({ completePairs: 3, comparable: 3, availableBoth: 2,
      denominator: 2, meanDelta: 0, excluded: 1, exclusions: { UNAVAILABLE: 1 } });
  });

  it('keeps per-run eligibility and Phase 9 non-comparability distinct from membership and availability', () => {
    const inputs = [control('BASELINE', 'eligible', { tokens: 0, successfulTokens: 0 }, { success: false }),
      control('MULTI_AGENT', 'eligible', { tokens: 5, successfulTokens: 5 }, { success: true }),
      control('BASELINE', 'non-comparable', { tokens: 0 }, { comparable: false }),
      control('MULTI_AGENT', 'non-comparable', { tokens: 10 })];
    const report = aggregateAuthoritativePairing(inputs);
    expect(report.ledger).toMatchObject({ completePairs: 2, nonComparablePairs: 1 });
    expect(metric(report, 'tokens')).toMatchObject({ denominator: 1, meanDelta: 5 });
    expect(metric(report, 'successfulTokens')).toMatchObject({ denominator: 0, meanDelta: null,
      exclusions: { NOT_ELIGIBLE: 1, NON_COMPARABLE: 1 } });
  });

  it('produces all four autonomous outcome categories without promoting Human-Augmented failures', () => {
    const inputs = ([[true, true], [true, false], [false, true], [false, false]] as const).flatMap(([b, m], index) => [
      control('BASELINE', `outcome-${index}`, {}, { success: b }),
      control('MULTI_AGENT', `outcome-${index}`, {}, { success: m })
    ]);
    const before = aggregateAuthoritativePairing(inputs);
    const after = aggregateAuthoritativePairing(inputs.map((input) => ({
      ...input, analytics: { ...input.analytics, humanAugmented: input.analytics.autonomousSuccess === false }
    })));
    expect(before.autonomous).toEqual({ counts: { BOTH_SUCCESS: 1, BASELINE_ONLY_SUCCESS: 1,
      MULTI_AGENT_ONLY_SUCCESS: 1, BOTH_FAILURE: 1 }, denominator: 4, excluded: 0 });
    expect(after.autonomous).toEqual(before.autonomous);
  });

  it('compares only PASS/FAIL Oracle observations, retaining other statuses as excluded rather than FAIL', () => {
    const statuses: readonly (readonly [OracleStatus, OracleStatus])[] = [
      ['PASS', 'PASS'], ['PASS', 'FAIL'], ['FAIL', 'PASS'], ['FAIL', 'FAIL'],
      ['NOT_AVAILABLE', 'PASS'], ['EXECUTION_ERROR', 'FAIL'], ['BLOCKED', 'PASS']
    ];
    const outcomes = statuses.map(([b, m]) => pairedOracleOutcome(b, m));
    expect(outcomes).toEqual(['BOTH_PASS', 'BASELINE_ONLY_PASS', 'MULTI_AGENT_ONLY_PASS', 'BOTH_FAIL', null, null, null]);
    expect(outcomes.filter((outcome) => outcome !== null)).toHaveLength(4);
    evidence.oracleControls = statuses.map(([baseline, multiAgent], index) => ({ baseline, multiAgent, outcome: outcomes[index] }));
  });

  it('keeps Build PASS separate from unavailable, incomplete and complete coverage', () => {
    const inputs = [control('BASELINE', 'coverage-a'), control('MULTI_AGENT', 'coverage-a'),
      control('BASELINE', 'coverage-b'), control('MULTI_AGENT', 'coverage-b')];
    const coverage: AnalyticsRunView['buildCoverage'][number][] = ['UNAVAILABLE', 'COMPLETE', 'COMPLETE', 'INCOMPLETE'];
    const report = aggregateAuthoritativePairing(inputs.map((input, index) => ({
      ...input, analytics: { ...input.analytics, buildCoverage: [coverage[index]!] }
    })));
    expect(report.oracles.find((row) => row.oracle === 'BUILD_SYNTAX')).toMatchObject({ denominator: 2, counts: { BOTH_PASS: 2 } });
    expect(report.buildCoverage).toEqual({ counts: { 'COMPLETE/INCOMPLETE': 1, 'UNAVAILABLE/COMPLETE': 1 }, denominator: 2, excluded: 0 });
    evidence.buildControls = report.buildCoverage;
  });

  it('is multiset-deterministic, input-immutable, and exposes accounting/order distribution per block', () => {
    const inputs = freeze([control('BASELINE', 'one'), control('MULTI_AGENT', 'one'),
      control('BASELINE', 'two', {}, { block: 'other-block' })]);
    const expected = aggregateAuthoritativePairing(inputs);
    expect(aggregateAuthoritativePairing([...inputs].reverse())).toEqual(expected);
    expect(aggregateAuthoritativePairing([inputs[2]!, inputs[0]!, inputs[1]!])).toEqual(expected);
    expect(expected.blocks).toHaveLength(2);
    expect(expected.blocks.reduce((sum, block) => sum + block.totalV5Runs, 0)).toBe(3);
  });

  it('renders negative/zero observed differences and unavailable zero-denominator data without causal wording', () => {
    expect(formatPairedDifference(-20)).toBe('-20');
    expect(formatPairedDifference(0)).toBe('0');
    expect(formatPairedDifference(null)).toBe('Unavailable');
    const empty = aggregateAuthoritativePairing([]);
    expect(empty.numeric.every((row) => row.denominator === 0 && row.meanDelta === null)).toBe(true);
    const html = renderToStaticMarkup(React.createElement(AuthoritativePairingDisplay, { report: empty }));
    expect(html).toContain('Unavailable');
    expect(html).toContain('Paired denominator');
    expect(html).not.toMatch(/NaN|Infinity|caused improvement|statistically significant|better because of/i);
    const observed = aggregateAuthoritativePairing([
      control('BASELINE', 'observed-zero', { tokens: 0 }), control('MULTI_AGENT', 'observed-zero', { tokens: 0 })
    ]);
    expect(renderToStaticMarkup(React.createElement(AuthoritativePairingDisplay, { report: observed })))
      .toContain('<td>tokens</td><td>0</td><td>1</td>');
  });

  it('roundtrips real plans, HUMAN finalization, repeated API replay and additive mixed-version analytics without runtime calls', async () => {
    const original = aggregateAuthoritativePairing(fixture.pair.map(normalized));
    expect(original.autonomous.counts.MULTI_AGENT_ONLY_SUCCESS).toBe(1);
    const human = await fixture.finalizeBaseline();
    expect(human.humanFinalization?.owner).toBe('HUMAN');
    const humanSummary = (await fixture.runtime.storage.listRuns()).find((summary) => summary.metadata.runId === human.metadata.runId);
    if (!humanSummary?.analytics) throw new Error('Missing finalized human analytics.');
    const currentInputs = fixture.pair.map((run) => run.metadata.mode === 'BASELINE'
      ? { run: human, analytics: humanSummary.analytics! } : normalized(run));
    const current = aggregateAuthoritativePairing(currentInputs);
    expect(current.autonomous).toEqual(original.autonomous);
    expect(current.pairs.map((pair) => pair.authoritativePairKey)).toEqual(original.pairs.map((pair) => pair.authoritativePairKey));
    expect(current.pairs[0]!.humanAugmented.baseline).toBe(true);
    const context = fixture.runtime.inputs[0]!.context;
    for (const source of fixture.singleton) {
      const unavailable = (telemetry: StoredRunV5['session']['cumulativeTelemetry']) => ({
        ...telemetry, promptTokens: null, completionTokens: null, tokenUsageAvailable: false
      });
      await fixture.runtime.storage.saveLegacyRun({ ...source.session,
        cumulativeTelemetry: unavailable(source.session.cumulativeTelemetry),
        iterations: source.session.iterations.map((iteration) => ({ ...iteration, telemetry: unavailable(iteration.telemetry) }))
      }, source.metadata.mode, context.modelConfig, context.category, context.experimentProfile, context.targetSources, context.testSources);
    }
    const calls = fixture.runtime.calls();
    const getRun = TelemetryStorage.prototype.getRun;
    jest.spyOn(TelemetryStorage.prototype, 'getRun').mockImplementation((id) => getRun.call(fixture.runtime.storage, id));
    for (let iteration = 0; iteration < 2; iteration += 1) {
      const reread: PairingInput[] = [];
      for (const input of currentInputs) {
        const response = await fastify.inject({ method: 'GET', url: `/api/experiments/${input.run.metadata.runId}` });
        expect(response.statusCode).toBe(200);
        reread.push({ run: parseStoredRunV5(response.json()), analytics: input.analytics });
      }
      expect(aggregateAuthoritativePairing(reread)).toEqual(current);
    }
    const summaries = await fixture.runtime.storage.listRuns();
    const report = await fixture.runtime.storage.getAggregatedMetrics();
    expect(report.totalRuns).toBe(6);
    expect(report.analytics).toEqual(aggregateAnalytics(summaries));
    expect(report.comparison?.modes.BASELINE).toEqual(aggregateAnalytics(summaries.filter((run) => run.metadata.mode === 'BASELINE'), true));
    expect(report.legacyPairingKind).toBe('LEGACY_HEURISTIC');
    expect(report.pairedTasks).toHaveLength(1);
    expect(report.authoritativePairing?.ledger).toMatchObject({ totalV5Runs: 4, completePairs: 1, candidateGroups: 3 });
    const getMetrics = TelemetryStorage.prototype.getAggregatedMetrics;
    jest.spyOn(TelemetryStorage.prototype, 'getAggregatedMetrics')
      .mockImplementation((filters) => getMetrics.call(fixture.runtime.storage, filters));
    const api = await fastify.inject({ method: 'GET', url: '/api/analytics/summary' });
    expect(api.statusCode).toBe(200);
    expect(api.json()).toEqual(report);
    expect(fixture.runtime.calls()).toEqual(calls);
    evidence.realRoundtrip = { singleton: fixture.singleton.map((run) => ({ runId: run.metadata.runId, replication: run.replication })),
      planned: fixture.plans, original, afterHuman: current, rawTotal: report.totalRuns, rawAnalytics: report.analytics,
      authoritative: report.authoritativePairing, legacyKind: report.legacyPairingKind, callsBefore: calls, callsAfter: fixture.runtime.calls() };
  }, 60_000);
});
