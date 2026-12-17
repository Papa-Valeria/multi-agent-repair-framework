import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { AggregatedMetricsReport, AnalyticsAggregate, AnalyticsRunView, RunSummary } from '../src/types/analytics.js';
import type { WorkbenchSessionState } from '../src/types/domain.js';
import type { StoredRunV5 } from '../src/types/experimentV5.js';
import type { PersistedStoredRun } from '../src/types/storedRun.js';
import { NUMERIC_METRICS } from '../src/analytics/AnalyticsSemantics.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import { AnalyticsOverview } from '../client/src/components/MetricDisplay.js';
import { RunSummaryDetails, StoredRunDetails } from '../client/src/components/RunDetails.js';
import { SessionHeader } from '../client/src/components/SessionHeader.js';
import { TelemetryHUD } from '../client/src/components/TelemetryHUD.js';
import { DiagnosticsInspector } from '../client/src/components/DiagnosticInspector.js';
import { ActionToolbar } from '../client/src/components/ActionToolbar.js';
import { AnalyticsView } from '../client/src/components/AnalyticsView.js';
import { replayPresentation } from '../client/src/utils/semanticDisplay.js';
import { createPlannedExecution, fastify, repairPatch, reviewerResponse, type PlannedExecution } from './helpers/PlannedV5Execution.js';

jest.setTimeout(180_000);
const render = (element: React.ReactElement) => renderToStaticMarkup(element);
function analytics(run: RunSummary): AnalyticsRunView {
  if (!run.analytics) throw new Error('Expected the frozen Phase9 analytics view.');
  return run.analytics;
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

describe('Frontend Phase10 contract and component rendering', () => {
  let success: StoredRunV5;
  let summary: RunSummary;
  let report: AggregatedMetricsReport;
  let empty: AggregatedMetricsReport;
  let human: StoredRunV5;
  let humanSummary: RunSummary;
  let flapping: StoredRunV5;
  let flappingSummary: RunSummary;
  let legacy: { run: PersistedStoredRun; summary: RunSummary }[];
  let pre8c: { run: StoredRunV5; summary: RunSummary };
  let live: PlannedExecution | undefined;

  const capture = async (runtime: PlannedExecution, task: string) => {
    const response = await runtime.execute(task);
    expect(response.statusCode).toBe(200);
    const id = response.json<WorkbenchSessionState>().runId!;
    const run = await runtime.storage.getRun(id);
    const view = (await runtime.storage.listRuns()).find((entry) => entry.metadata.runId === id);
    if (run?.schemaVersion !== 5 || !view) throw new Error('Expected validated V5 and Phase9 summary.');
    return { run, summary: view };
  };
  beforeAll(async () => {
    await fastify.ready();
    try {
      live = await createPlannedExecution();
      ({ run: success, summary } = await capture(live, 'frontend-success'));
      report = await live.storage.getAggregatedMetrics();
      const emptyDirectory = await fs.mkdtemp(path.join(live.root, 'empty-'));
      empty = await new TelemetryStorage(emptyDirectory).getAggregatedMetrics();
      const context = live.inputs[0]!.context;
      const unavailableTotal = (telemetry: WorkbenchSessionState['cumulativeTelemetry']) => ({
        ...telemetry, promptTokens: null, completionTokens: null, tokenUsageAvailable: false
      });
      const legacyId = await live.storage.saveLegacyRun({ ...success.session,
        cumulativeTelemetry: unavailableTotal(success.session.cumulativeTelemetry),
        iterations: success.session.iterations.map((iteration) => ({ ...iteration, telemetry: unavailableTotal(iteration.telemetry) }))
      }, context.mode, context.modelConfig, context.category, context.experimentProfile, context.targetSources, context.testSources);
      const v4 = await live.storage.getRun(legacyId);
      if (v4?.schemaVersion !== 4) throw new Error('Expected explicit legacy V4 fixture.');
      const { experimentProfile, testSources: _testSources, ...base } = v4;
      for (const version of [1, 2, 3]) {
        await fs.writeFile(path.join(live.artifacts, `legacy-${version}.json`), JSON.stringify({
          ...base, schemaVersion: version, ...(version === 1 ? {} : { experimentProfile })
        }));
      }
      legacy = [];
      for (const view of (await live.storage.listRuns()).filter((item) => item.schemaVersion !== 5)) {
        const run = await live.storage.getRun(view.metadata.runId);
        // The fixtures share an identity; select each validated schema through its own archive directory.
        if (!run) throw new Error('Expected legacy fixture.');
        const directory = await fs.mkdtemp(path.join(live.root, `legacy-${view.schemaVersion}-`));
        const fixture = view.schemaVersion === 4 ? v4 : { ...base, schemaVersion: view.schemaVersion,
          ...(view.schemaVersion === 1 ? {} : { experimentProfile }) };
        await fs.writeFile(path.join(directory, 'fixture.json'), JSON.stringify(fixture));
        const storage = new TelemetryStorage(directory);
        const materialized = await storage.getRun(view.metadata.runId);
        if (!materialized) throw new Error('Expected materialized historical schema.');
        legacy.push({ run: materialized, summary: (await storage.listRuns())[0]! });
      }
      const old = { ...success, observationVersion: undefined, technicalGateObservations: undefined,
        semanticIterations: success.semanticIterations.map((iteration) => ({
          ...iteration, oracleObservations: iteration.oracleObservations.map((observation) => {
            if (observation.oracle !== 'BUILD_SYNTAX') return observation;
            const coverage = observation.buildEvidence?.coverage;
            if (coverage?.status !== 'OBSERVED') throw new Error('Expected observed coverage.');
            return { ...observation, buildCoverage: { status: 'OBSERVED', proof: 'FILE_MANIFEST',
              coveredFiles: coverage.manifest.files, requiredFiles: coverage.requiredFiles, manifestHash: coverage.manifestHash } };
          })
        })) };
      const directory = await fs.mkdtemp(path.join(live.root, 'pre8c-'));
      await fs.writeFile(path.join(directory, 'old.json'), JSON.stringify(old, (key, value: unknown) => key === 'buildEvidence' ? undefined : value));
      const storage = new TelemetryStorage(directory);
      const oldRun = await storage.getRun(success.metadata.runId);
      if (oldRun?.schemaVersion !== 5) throw new Error('Expected valid pre-amendment V5.');
      pre8c = { run: oldRun, summary: (await storage.listRuns())[0]! };
      await live.cleanup(); live = undefined;

      live = await createPlannedExecution({ completions: ['No extractable patch'], tokensAvailable: false });
      await capture(live, 'frontend-human');
      const approval = await fastify.inject({ method: 'POST', url: '/api/tasks/frontend-human/approve',
        payload: { repoPath: live.repository, overrideDiff: `${repairPatch()}\n` } });
      expect(approval.statusCode).toBe(200);
      humanSummary = (await live.storage.listRuns())[0]!;
      const approved = await live.storage.getRun(humanSummary.metadata.runId);
      if (approved?.schemaVersion !== 5) throw new Error('Expected persisted human finalization.');
      human = approved;
      await live.cleanup(); live = undefined;

      live = await createPlannedExecution({ mode: 'MULTI_AGENT', maxIterations: 3, maxTechnicalAttempts: 3,
        completions: [repairPatch('null'), reviewerResponse, repairPatch('null'), repairPatch('null')] });
      ({ run: flapping, summary: flappingSummary } = await capture(live, 'frontend-flapping'));
    } finally {
      await live?.cleanup(); live = undefined;
    }
  });
  afterAll(async () => { await fastify.close(); });

  const details = (run = success, view = summary) => render(React.createElement(StoredRunDetails, { run, summary: view }));
  const coverageSummary = (status: AnalyticsRunView['buildCoverage'][number]): RunSummary => ({
    ...summary, analytics: { ...analytics(summary), buildCoverage: [status] }
  });
  const withoutObservations = (source: AnalyticsAggregate, reason: 'UNAVAILABLE' | 'NOT_COMPARABLE'): AnalyticsAggregate => {
    const absent = { ...source.autonomousSuccess, included: 0, excluded: source.totalRuns,
      numerator: 0, denominator: 0, value: null,
      exclusions: { UNAVAILABLE: 0, NOT_COMPARABLE: 0, LEGACY_UNKNOWN: 0, INVALID_FOR_METRIC: 0, NOT_ELIGIBLE: 0, [reason]: source.totalRuns } };
    const metrics = { ...source.metrics };
    for (const name of NUMERIC_METRICS) metrics[name] = absent;
    return { ...source, autonomousSuccess: absent, humanAugmented: absent, approvedHumanAugmented: absent, metrics };
  };

  it('renders the analytics screen shell without crashing before data arrives', () => {
    expect(render(React.createElement(AnalyticsView, { onReplay: () => undefined, replayLocked: false }))).toContain('Research Analytics');
  });
  it.each(['Overview', 'Performance', 'Efficiency', 'Oracles', 'Runs'] as const)(
    'exposes runtime stratification in the %s section',
    (initialSection) => {
      const markup = render(React.createElement(AnalyticsView, {
        initialSection, onReplay: () => undefined, replayLocked: false
      }));
      expect(markup).toContain('aria-label="Runtime"');
      expect(markup).toContain('Python / pytest');
      expect(markup).toContain('Java / Maven / JUnit 5');
      expect(markup).toContain('Unknown / legacy');
    }
  );
  it('renders positive available aggregate observations with quantitative support', () => {
    const markup = render(React.createElement(AnalyticsOverview, { report }));
    expect(markup).toContain('Autonomous success');
    expect(markup).toContain('100%');
    expect(markup).toContain('Observed: 1 / 1');
  });
  it('renders an empty backend report without zero-percent success', () => {
    const markup = render(React.createElement(AnalyticsOverview, { report: empty }));
    expect(markup).toContain('No observations');
    expect(markup).not.toMatch(/(?:>|: )0%</);
  });
  it.each(['UNAVAILABLE', 'NOT_COMPARABLE'] as const)('renders all-%s aggregates without a fabricated zero', (reason) => {
    if (!report.analytics || !report.comparison) throw new Error('Expected Phase9 report.');
    const changed = { ...report, analytics: withoutObservations(report.analytics, reason),
      comparison: { ...report.comparison, modes: {
        BASELINE: withoutObservations(report.comparison.modes.BASELINE, reason),
        MULTI_AGENT: withoutObservations(report.comparison.modes.MULTI_AGENT, reason)
      } } };
    const markup = render(React.createElement(AnalyticsOverview, { report: changed }));
    expect(markup).toContain(reason === 'NOT_COMPARABLE' ? 'Not comparable' : 'Unavailable');
    expect(markup).not.toMatch(/NaN|Infinity|undefined|>null</);
  });
  it.each(['Baseline', 'Multi-Agent'])('uses neutral mode label %s', (label) => {
    expect(render(React.createElement(AnalyticsOverview, { report }))).toContain(label);
  });
  it('explicitly calls V5 comparison unpaired without claiming causal improvement', () => {
    const markup = render(React.createElement(AnalyticsOverview, { report }));
    expect(markup).toContain('Unpaired cross-mode description');
    expect(markup).toContain('No matched-task or causal improvement is implied');
  });
  it('keeps the legacy pairing tab explicitly separate from V5', () => {
    const markup = render(React.createElement(AnalyticsView, { onReplay: () => undefined, replayLocked: false }));
    expect(markup).toContain('Legacy convenience pairs (V1–V4 only)');
    const pairing = markup.match(/<section\b[^>]*aria-labelledby="analytics-legacy-pairs-title"[^>]*>(.*?)<\/section>/)?.[1];
    expect(pairing).toContain('<h3 id="analytics-legacy-pairs-title">Legacy convenience pairs (V1–V4 only)</h3>');
    expect(pairing).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>.*?Suite Aggregata<\/button>/);
    expect(pairing).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>.*?Legacy convenience pairs \(V1–V4 only\)<\/button>/);
    expect(pairing).not.toContain('id="paired-task"');
  });
  it.each(['Performance', 'Efficiency', 'Oracles', 'Runs'] as const)('does not render legacy pairing in %s', (initialSection) => {
    const markup = render(React.createElement(AnalyticsView, { initialSection, onReplay: () => undefined, replayLocked: false }));
    expect(markup).not.toContain('Legacy convenience pairs (V1–V4 only)');
  });
  it('renders autonomous success without deriving it from approval', () => {
    expect(details()).toContain('Autonomous: Succeeded (CONVERGED)');
  });
  it('keeps approved Human-Augmented failure visibly autonomous failed', () => {
    const markup = details(human, humanSummary);
    expect(markup).toContain('Autonomous: Failed');
    expect(markup).toContain('Human finalization: APPROVED; Human-Augmented:');
    expect(markup).toContain('Yes');
    expect(markup).not.toContain('Autonomous: Succeeded');
  });
  it('renders human finalization without fabricating an autonomous candidate', () => {
    expect(human.candidates).toHaveLength(0);
    const markup = details(human, humanSummary);
    expect(markup).toContain('No autonomous candidate');
    expect(markup).toContain('Human finalization patch');
    expect(markup).not.toContain('Candidate 1');
  });
  it('renders finalization rejected separately from autonomous failure', () => {
    const view = { ...humanSummary, metadata: { ...humanSummary.metadata, finalizationStatus: 'REJECTED' as const } };
    const markup = render(React.createElement(RunSummaryDetails, { run: view }));
    expect(markup).toContain('REJECTED');
    expect(markup).toContain('Autonomous: Failed');
  });
  it('does not present a pending draft as Human-Augmented', () => {
    const markup = render(React.createElement(ActionToolbar, {
      canApprove: true, canReject: true, finalizationStatus: 'NOT_FINALIZED', hasPendingHumanOverride: true,
      isHumanAugmented: false, isFinalizing: false, onApprove: async () => undefined, onReject: async () => undefined
    }));
    expect(markup).toContain('Human Override pendente');
    expect(markup).not.toContain('Sessione Human-Augmented');
  });
  it('labels autonomous and human statuses in the session header', () => {
    const markup = render(React.createElement(SessionHeader, {
      taskId: human.metadata.taskId, autonomousStatus: 'FAILED', finalizationStatus: 'APPROVED',
      isHumanAugmented: true, targetFiles: [], livePhase: null, iterationsCount: 0,
      selectedIteration: 0, onSelectIteration: () => undefined
    }));
    expect(markup).toContain('Autonomous: Failed');
    expect(markup).toContain('Human finalization: APPROVED');
    expect(markup).toContain('Human-Augmented: Yes');
  });
  it.each(['semanticIterations', 'technicalAttempts', 'coderInvocations', 'reviewerInvocations', 'candidates'] as const)(
    'renders the supplied precise counter %s including zero', (name) => {
      const view = { ...humanSummary, analytics: { ...analytics(humanSummary),
        metrics: { ...analytics(humanSummary).metrics, [name]: 0 } } };
      const markup = render(React.createElement(RunSummaryDetails, { run: view }));
      expect(markup).toContain('<dd>0</dd>');
      expect(markup).not.toContain('Unknown — legacy counter');
    });
  it('shows all counter dimensions separately for a real Multi-Agent trace', () => {
    const markup = details(flapping, flappingSummary);
    for (const [label, value] of Object.entries({
      'Semantic iterations': 1, 'Technical attempts': 3, 'Coder invocations': 3, 'Reviewer invocations': 1, Candidates: 3
    })) {
      expect(markup).toContain(`<dt>${label}</dt><dd>${value}</dd>`);
    }
  });
  it('renders RAW and APPLIED patch provenance', () => {
    expect(details()).toContain('RAW patch');
    expect(details()).toContain('APPLIED patch');
  });
  it('renders NORMALIZED provenance only when the field is present', () => {
    const changed = { ...success, candidates: success.candidates.map((candidate) => ({
      ...candidate, patch: { ...candidate.patch, normalizedPatch: candidate.patch.rawPatch, normalization: 'HUNK_COUNT_RECOUNT' as const }
    })) };
    expect(details(changed)).toContain('NORMALIZED patch');
  });
  it('does not claim an unapplied candidate was applied', () => {
    const changed = { ...success, candidates: success.candidates.map((candidate) => ({
      ...candidate, patch: { ...candidate.patch, appliedPatch: null }
    })) };
    expect(details(changed)).not.toContain('APPLIED patch');
    expect(details(changed)).toContain('Not applied');
  });
  it('renders pre-apply rejection rather than an application failure', () => {
    const markup = details(flapping, flappingSummary);
    expect(markup).toContain('Technically applicable — rejected before apply (PRE_APPLY_POLICY)');
    expect(markup).not.toContain('Apply failed');
  });
  it('distinguishes RAW and NORMALIZED technical-gate evaluations', () => {
    const gates = success.technicalGateObservations;
    if (!gates?.[0]) throw new Error('Expected observed gate.');
    const changed = { ...success, technicalGateObservations: [gates[0], {
      ...gates[0], evaluationId: 'normalized-display', representation: 'NORMALIZED' as const
    }] };
    expect(details(changed)).toContain('RAW evaluation');
    expect(details(changed)).toContain('NORMALIZED evaluation');
  });
  it('does not collapse applicability EXECUTION_ERROR into FAIL', () => {
    const gates = success.technicalGateObservations;
    if (!gates) throw new Error('Expected observed gates.');
    const changed = { ...success, technicalGateObservations: gates.map((gate) => ({
      ...gate, result: gate.result ? { ...gate.result, status: 'EXECUTION_ERROR' as const,
        evidence: { ...gate.result.evidence, reason: 'Gate execution unavailable' } } : null
    })) };
    expect(details(changed)).toContain('EXECUTION_ERROR — Execution error');
  });
  it('renders a gate error without fabricating a result or candidate', () => {
    const failure = human.session.failure;
    const gates = success.technicalGateObservations;
    if (!failure || !gates) throw new Error('Expected failure and observed gates.');
    const changed = { ...success, technicalGateObservations: gates.map((gate) => ({
      ...gate, result: null, error: failure
    })) };
    expect(details(changed)).toContain('Not observed — no Oracle result');
    expect(details(changed)).toContain('Error:');
  });
  it.each(['UNAVAILABLE', 'COMPLETE', 'INCOMPLETE'] as const)('renders Build PASS separately from %s coverage', (status) => {
    const markup = details(success, coverageSummary(status));
    expect(markup).toContain('Command: PASS — Passed');
    expect(markup).toContain(`Coverage: ${status === 'COMPLETE' ? 'Complete' : status === 'INCOMPLETE' ? 'Incomplete' : 'Unavailable'}`);
    expect(markup).not.toContain('Build fully verified');
  });
  it('shows blockedBy from the structured Oracle observation', () => {
    const changed = { ...success, semanticIterations: success.semanticIterations.map((iteration) => ({
      ...iteration, oracleObservations: iteration.oracleObservations.map((observation) => observation.oracle === 'SEMGREP'
        ? { ...observation, status: 'BLOCKED' as const, blockedBy: 'BUILD_SYNTAX' as const, blockedReason: 'Build gate not passed' } : observation)
    })) };
    expect(details(changed)).toContain('Blocked by BUILD_SYNTAX: Build gate not passed');
    expect(details(changed)).toContain('BLOCKED — Blocked');
  });
  it.each([1, 2, 3, 4])('renders validated legacy V%i without synthetic V5 counters', (version) => {
    const fixture = legacy.find((item) => item.run.schemaVersion === version);
    if (!fixture) throw new Error(`Missing V${version}.`);
    const markup = render(React.createElement(StoredRunDetails, { run: fixture.run, summary: fixture.summary }));
    expect(markup).toContain('Unknown — legacy counter not recorded');
    expect(markup).not.toMatch(/NaN|Infinity|undefined|>null</);
    expect(replayPresentation(fixture.run).modelConfig.modelName).toBe(success.experimentProfile.modelConfig.modelName);
  });
  it('keeps V1 comparability and human augmentation explicitly unknown', () => {
    const fixture = legacy.find((item) => item.run.schemaVersion === 1)!;
    const markup = render(React.createElement(RunSummaryDetails, { run: fixture.summary }));
    expect(markup).toContain('UNKNOWN — Comparability unknown');
    expect(markup).toContain('Unknown');
  });
  it('renders validated pre-8C V5 without amended gate observations', () => {
    expect(details(pre8c.run, pre8c.summary)).toContain('Technical gate observations: Unavailable — pre-amendment record');
  });
  it('renders current 8C V5 and 8D finalization without crashing', () => {
    for (const markup of [details(), details(human, humanSummary)]) expect(markup).not.toMatch(/NaN|Infinity|undefined|>null</);
  });
  it('uses the V5 profile and snapshot without reading legacy-only fields', () => {
    const presentation = replayPresentation(success);
    expect(presentation.modelConfig).toEqual(success.experimentProfile.modelConfig);
    expect(presentation.targetSources).not.toBeNull();
    expect(presentation.testSources).not.toBeNull();
  });
  it('keeps a pre-amendment missing source snapshot unavailable rather than an empty file', () => {
    const changed = { ...success, fixtureSnapshot: { ...success.fixtureSnapshot, manifest: null } };
    expect(replayPresentation(changed).targetSources).toBeNull();
    expect(replayPresentation(changed).testSources).toBeNull();
  });
  it('does not make CREATE a failure category or special negative mode', () => {
    const view = { ...summary, metadata: { ...summary.metadata, category: 'CREATE' as const } };
    const markup = render(React.createElement(RunSummaryDetails, { run: view }));
    expect(markup).toContain('CREATE');
    expect(markup).toContain('Autonomous: Succeeded');
  });
  it('shows observed zero duration and tokens in the HUD', () => {
    const view = { ...summary, analytics: { ...analytics(summary),
      metrics: { ...analytics(summary).metrics, tokens: 0, inferenceDurationMs: 0, oracleDurationMs: 0 } } };
    const markup = render(React.createElement(TelemetryHUD, {
      telemetry: success.session.cumulativeTelemetry, summary: view, currentIteration: 0, maxIterations: 1
    }));
    expect(markup).toContain('0 ms');
    expect(markup).toContain('0 tokens');
  });
  it('shows unavailable run tokens and Oracle duration in the HUD without summing a partial total', () => {
    const view = { ...humanSummary, analytics: { ...analytics(humanSummary),
      metrics: { ...analytics(humanSummary).metrics, tokens: null, oracleDurationMs: null } } };
    const markup = render(React.createElement(TelemetryHUD, {
      telemetry: human.session.cumulativeTelemetry, summary: view, currentIteration: 0, maxIterations: 1
    }));
    expect(markup).toContain('Total run token footprint: Unavailable');
    expect(markup).toContain('Oracle duration: Unavailable');
  });
  it.each(['PASS', 'FAIL', 'NOT_AVAILABLE', 'EXECUTION_ERROR', 'BLOCKED'] as const)(
    'gives diagnostics Oracle %s accessible text rather than color alone', (status) => {
      const markup = render(React.createElement(DiagnosticsInspector, { findings: [], semgrepStatus: status }));
      expect(markup).toContain(status);
    });
  it('does not hardcode a 100% score for a PASS badge', () => {
    const testReport = success.session.iterations[0]!.verification.testReport;
    const markup = render(React.createElement(DiagnosticsInspector, {
      findings: [], semgrepStatus: 'PASS', testReport, testPassRatePct: 87.5
    }));
    expect(markup).toContain('87.5%');
    expect(markup).not.toMatch(/>100%</);
    expect(markup).not.toContain('Pass rate 100%');
  });
  it('uses the selected runtime observation when no final-run rate is supplied', () => {
    const source = success.session.iterations[0]!.verification.testReport;
    if (!source) throw new Error('Expected functional test observation.');
    const markup = render(React.createElement(DiagnosticsInspector, {
      findings: [], semgrepStatus: 'PASS',
      testReport: { ...source, oracleStatus: 'FAIL', passRate: 0.25, passedTests: 1, totalTests: 4, failedTests: 3 }
    }));
    expect(markup).toContain('Pass rate 25%');
    expect(markup).toContain('passed 1/4');
  });
  it('does not present a zero-test denominator as observed zero-percent success', () => {
    const source = success.session.iterations[0]!.verification.testReport;
    if (!source) throw new Error('Expected functional test observation.');
    const markup = render(React.createElement(DiagnosticsInspector, {
      findings: [], semgrepStatus: 'PASS',
      testReport: { ...source, passRate: 0, passedTests: 0, totalTests: 0 }
    }));
    expect(markup).toContain('Pass rate Unavailable');
    expect(markup).not.toContain('Pass rate 0%');
  });
  it('keeps desktop and narrow-view semantic panels intrinsically wrapping', () => {
    const overview = render(React.createElement(AnalyticsOverview, { report }));
    const diagnostics = render(React.createElement(DiagnosticsInspector, { findings: [], semgrepStatus: null }));
    expect(overview).toContain('repeat(auto-fit, minmax(min(100%, 240px), 1fr))');
    expect(diagnostics).toContain('repeat(auto-fit, minmax(min(100%, 300px), 1fr))');
    expect(overview).toContain('overflow-wrap:anywhere');
  });
  it('renders absent diagnostic data without false FAIL or accidental null text', () => {
    const markup = render(React.createElement(DiagnosticsInspector, { findings: [], semgrepStatus: null }));
    expect(markup).toContain('Not observed — no Oracle result');
    expect(markup).not.toMatch(/NaN|Infinity|undefined|>null</);
  });
  it('keeps payloads immutable and adapter/render results deterministic', () => {
    freeze(success); freeze(summary); freeze(report);
    const before = JSON.stringify({ success, summary, report });
    expect(details()).toBe(details());
    expect(replayPresentation(success)).toEqual(replayPresentation(success));
    expect(render(React.createElement(AnalyticsOverview, { report }))).toBe(render(React.createElement(AnalyticsOverview, { report })));
    expect(JSON.stringify({ success, summary, report })).toBe(before);
  });
});
