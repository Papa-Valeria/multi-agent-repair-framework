import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { aggregateAnalytics, NUMERIC_METRICS } from '../src/analytics/AnalyticsSemantics.js';
import { createFixtureIdentity } from '../src/experiments/FixtureIdentity.js';
import { GitManager } from '../src/git/GitManager.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import type { AnalyticsMetric, RunSummary } from '../src/types/analytics.js';
import type { StoredRunV5 } from '../src/types/experimentV5.js';
import { PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import { BUILD_MANIFEST_PREFIX } from '../src/verification/BuildEvidence.js';
import { formatBoolean, formatDuration, formatTokens, oracleLabel, replayPresentation } from '../client/src/utils/semanticDisplay.js';
import { fastify, repairPatch, reviewerResponse, type PlannedExecution } from './helpers/PlannedV5Execution.js';
import {
  qualificationProjection, qualifyExecution, readQualificationV5, type QualificationObservation
} from './helpers/QualificationExecution.js';

const realGate = GitManager.prototype.evaluateApplicabilityWithStructure;
const observations: QualificationObservation[] = [];
const historical: RunSummary[] = [];
const historicalArtifacts: { version: string; artifact: unknown; summary: RunSummary }[] = [];
const humanBoundaries: { scenario: string; before: StoredRunV5; after: StoredRunV5; http: number; committed?: boolean }[] = [];
const denominatorLedger: { metric: string; comparative: boolean; expected: unknown; actual: AnalyticsMetric }[] = [];
const privateExportPattern = /[A-Z]:[\\/]+Users[\\/]+|Bearer\s+[A-Za-z0-9._-]+|sk-[A-Za-z0-9]{20,}/i;
const view = (record: QualificationObservation) => {
  if (!record.summary.analytics) throw new Error('Missing analytics observation.');
  return record.summary.analytics;
};
const find = (name: string) => {
  const record = observations.find((item) => item.name === name);
  if (!record) throw new Error(`Missing executed qualification scenario: ${name}`);
  return record;
};

async function historicalFixtures(runtime: PlannedExecution, source: StoredRunV5) {
  const context = runtime.inputs[0]!.context;
  const unavailableUsage = (telemetry: StoredRunV5['session']['cumulativeTelemetry']) => ({
    ...telemetry, promptTokens: null, completionTokens: null, tokenUsageAvailable: false
  });
  const legacySession = { ...source.session,
    cumulativeTelemetry: unavailableUsage(source.session.cumulativeTelemetry),
    iterations: source.session.iterations.map((iteration) => ({
      ...iteration, telemetry: unavailableUsage(iteration.telemetry)
    })) };
  for (const version of [1, 2, 3, 4] as const) {
    const id = await runtime.storage.saveLegacyRun(legacySession, context.mode, context.modelConfig,
      context.category, context.experimentProfile, context.targetSources, context.testSources);
    const legacy = await runtime.storage.getRun(id);
    if (legacy?.schemaVersion !== 4) throw new Error('Expected writer-produced V4 as historical fixture seed.');
    const { testSources: _tests, experimentProfile, ...base } = legacy;
    const directory = await fs.mkdtemp(path.join(runtime.root, `history-v${version}-`));
    const bytes = version === 4 ? JSON.stringify(legacy) : JSON.stringify({
      ...base, schemaVersion: version, ...(version === 1 ? {} : { experimentProfile })
    }, (key, value: unknown) => version === 1 && key === 'oracleStatus' ? undefined : value);
    const file = path.join(directory, `${id}.json`);
    await fs.writeFile(file, bytes);
    const storage = new TelemetryStorage(directory);
    const rows = await storage.listRuns();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.schemaVersion).toBe(version);
    expect(await fs.readFile(file, 'utf8')).toBe(bytes);
    historical.push(rows[0]!);
    historicalArtifacts.push({ version: `V${version}`, artifact: await storage.getRun(id), summary: rows[0]! });
  }
  const pre8c = {
    ...source, observationVersion: undefined, technicalGateObservations: undefined,
    semanticIterations: source.semanticIterations.map((iteration) => ({
      ...iteration, oracleObservations: iteration.oracleObservations.map((observation) => {
        if (observation.oracle !== 'BUILD_SYNTAX') return observation;
        const coverage = observation.buildEvidence?.coverage;
        if (coverage?.status !== 'OBSERVED') throw new Error('The historical seed requires observed Build coverage.');
        return { ...observation, buildCoverage: { status: 'OBSERVED', proof: 'FILE_MANIFEST',
          coveredFiles: coverage.manifest.files, requiredFiles: coverage.requiredFiles, manifestHash: coverage.manifestHash } };
      })
    }))
  };
  const directory = await fs.mkdtemp(path.join(runtime.root, 'history-pre8c-'));
  const file = path.join(directory, `${source.metadata.runId}.json`);
  const bytes = JSON.stringify(pre8c, (key, value: unknown) => key === 'buildEvidence' ? undefined : value);
  await fs.writeFile(file, bytes);
  const storage = new TelemetryStorage(directory);
  const rows = await storage.listRuns();
  expect(rows).toHaveLength(1);
  historicalArtifacts.push({ version: 'V5-pre8C', artifact: await storage.getRun(source.metadata.runId), summary: rows[0]! });
  expect(await fs.readFile(file, 'utf8')).toBe(bytes);
}

async function approve(runtime: PlannedExecution, before: StoredRunV5, replacement: string, expectedHttp: number, ioFault = false) {
  if (ioFault) {
    const files = (await fs.readdir(runtime.artifacts)).filter((file) => file.includes(before.metadata.runId));
    expect(files).toHaveLength(1);
    const artifact = path.join(runtime.artifacts, files[0]!);
    runtime.update.mockImplementationOnce(async () => {
      await fs.writeFile(path.join(artifact, 'impossible-child'), 'Controlled post-commit OS I/O failure');
    });
  }
  const response = await fastify.inject({ method: 'POST', url: `/api/tasks/${before.metadata.taskId}/approve`,
    payload: { repoPath: runtime.repository, overrideDiff: `${repairPatch(replacement)}\n` } });
  expect(response.statusCode).toBe(expectedHttp);
  const after = await readQualificationV5(runtime, before.metadata.runId);
  expect(after.session.autonomousStatus).toBe(before.session.autonomousStatus);
  expect(after.session.terminationReason).toBe(before.session.terminationReason);
  expect(after.candidates).toEqual(before.candidates);
  expect(after.semanticIterations).toEqual(before.semanticIterations);
  if (ioFault) {
    const boundary = response.json<{ committed: boolean; commitHash: string }>();
    expect(boundary.committed).toBe(true);
    expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(boundary.commitHash);
    expect(after).toEqual(before);
  } else if (expectedHttp === 422) {
    expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(before.session.initialHead);
    expect(after.humanFinalization).toBeUndefined();
  } else {
    expect(after.humanFinalization?.owner).toBe('HUMAN');
    expect(after.humanFinalization?.commitHash).toBe((await runtime.git('rev-parse', 'HEAD')).stdout.trim());
  }
  humanBoundaries.push({ scenario: before.metadata.taskId, before, after, http: response.statusCode,
    ...(ioFault ? { committed: response.json<{ committed: boolean }>().committed } : {}) });
}

describe('Phase 12 experimental qualification Q01-Q10 (real runtime, controlled model/scanner boundaries)', () => {
  beforeAll(async () => {
    await fastify.ready();
    const capture = async (...args: Parameters<typeof qualifyExecution>) => {
      const observation = await qualifyExecution(...args);
      observations.push(observation);
      return observation;
    };
    await capture('golden', {}, undefined, historicalFixtures);
    await capture('create', { category: 'CREATE' });
    await capture('baseline-control', { completions: [repairPatch('null')], maxIterations: 2, maxTechnicalAttempts: 1 });
    await capture('multi-control', { mode: 'MULTI_AGENT', completions: [repairPatch('null'), reviewerResponse, repairPatch()],
      maxIterations: 2, maxTechnicalAttempts: 1 });
    await capture('positive-tokens', { mode: 'MULTI_AGENT',
      completions: [repairPatch('null'), reviewerResponse, repairPatch()], maxIterations: 2, maxTechnicalAttempts: 2 }, () => {
      const network = jest.mocked(globalThis.fetch);
      const original = network.getMockImplementation();
      if (!original) throw new Error('Missing configured model transport.');
      network.mockImplementation(async (input, init) => {
        const response = await original(input, init);
        if (init?.method !== 'POST') return response;
        const body: unknown = await response.json();
        if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error('Invalid controlled completion.');
        return Response.json({ ...body, usage: { prompt_tokens: 11, completion_tokens: 7 } });
      });
    });
    await capture('unavailable-tokens', { mode: 'MULTI_AGENT', tokensAvailable: false,
      completions: [repairPatch('null'), reviewerResponse, repairPatch()], maxIterations: 2, maxTechnicalAttempts: 2 });
    await capture('model-failure', { completions: [new Error('Controlled model transport failure')] });
    await capture('extraction-failure', { completions: ['no extractable patch'] });
    const nonApplicable = repairPatch().replace('-module.exports = () => false;', '-no matching source line;');
    await capture('structural-rejection', { completions: [nonApplicable.replace('@@ -1 +1 @@', '@@ -1,2 +1,2 @@')] });
    await capture('applicability-fail', { completions: [nonApplicable] });
    await capture('applicability-error', {}, (runtime) => {
      runtime.gate.mockImplementation(async (patch, scope, required, onValidated) => {
        const actual = await realGate.call(new GitManager(runtime.repository), patch, scope, required, onValidated);
        return { ...actual, result: { oracle: 'APPLICABILITY', status: 'EXECUTION_ERROR', required, durationMs: 0,
          summary: 'Controlled applicability process error',
          evidence: { patchHash: PATCH_HASH_V1(patch), applyMode: 'NOT_APPLICABLE', reason: 'Controlled process error' } } };
      });
    });
    await capture('applicability-exception', {}, (runtime) => {
      runtime.gate.mockRejectedValue(new Error('Controlled applicability exception'));
    });
    await capture('normalization-failure', { completions: [nonApplicable] }, (runtime) => {
      runtime.normalize.mockRejectedValue(new Error('Controlled normalization exception'));
    });
    await capture('application-failure', {}, (runtime) => {
      runtime.apply.mockRejectedValue(new Error('Controlled application failure'));
    });
    await capture('stagnation', { mode: 'MULTI_AGENT', maxIterations: 2, maxTechnicalAttempts: 2,
      completions: [repairPatch('null'), reviewerResponse, repairPatch('null')] });
    await capture('build-fail', { completions: [repairPatch('(')] });
    await capture('build-error', {}, (runtime) => { runtime.payload.buildOracleConfig.command = 'qualification-missing-compiler'; });
    await capture('semgrep-fail', {}, (runtime) => {
      runtime.semgrep.mockResolvedValue({ oracle: 'SEMGREP', status: 'FAIL', required: true, durationMs: 0,
        summary: 'Controlled positive scanner finding',
        evidence: { scannedFiles: ['src/target.js'], findings: [{ path: 'src/target.js', startLine: 1, endLine: 1,
          ruleId: 'qualification.controlled', severity: 'ERROR', message: 'Controlled finding' }] } });
    });
    await capture('semgrep-error', {}, (runtime) => {
      runtime.semgrep.mockResolvedValue({ oracle: 'SEMGREP', status: 'EXECUTION_ERROR', required: true, durationMs: 0,
        summary: 'Controlled scanner execution error', evidence: { scannedFiles: [], findings: [], executionError: 'Controlled error' } });
    });
    await capture('semgrep-unavailable', {}, (runtime) => {
      runtime.semgrep.mockResolvedValue({ oracle: 'SEMGREP', status: 'NOT_AVAILABLE', required: true, durationMs: 0,
        summary: 'Controlled scanner unavailability', evidence: { scannedFiles: [], findings: [] } });
    });
    await capture('budget-exhaustion', { mode: 'MULTI_AGENT', maxIterations: 2, maxTechnicalAttempts: 2,
      completions: [repairPatch('null'), reviewerResponse, repairPatch('0')] });
    await capture('rollback-failure', { completions: [repairPatch('null')] }, async (runtime) => {
      const initialHead = (await runtime.git('rev-parse', 'HEAD')).stdout.trim();
      runtime.rollback.mockResolvedValue({ status: 'FAILED', initialHead, finalHead: initialHead,
        repositoryClean: false, workingTreeStatus: ' M src/target.js', message: 'Controlled rollback failure' });
    });
    await capture('coverage-unavailable', {}, (runtime) => {
      runtime.payload.buildOracleConfig.args = ['-e', 'console.log("No coverage manifest")'];
    });
    await capture('coverage-incomplete', {}, (runtime) => {
      runtime.payload.buildOracleConfig.args = ['-e', `console.log(${JSON.stringify(BUILD_MANIFEST_PREFIX)} + JSON.stringify({files:[]}))`];
    });
    await capture('human-after-failure', { completions: [repairPatch('null')] }, undefined,
      (runtime, run) => approve(runtime, run, 'true', 200));
    await capture('human-no-candidate', { completions: ['no extractable patch'] }, undefined,
      (runtime, run) => approve(runtime, run, 'true', 200));
    await capture('human-precommit-failure', { completions: ['no extractable patch'] }, undefined,
      (runtime, run) => approve(runtime, run, 'null', 422));
    await capture('human-postcommit-io', { completions: ['no extractable patch'] }, undefined,
      (runtime, run) => approve(runtime, run, 'true', 500, true));
  }, 600_000);

  afterAll(async () => {
    try {
      const directory = process.env.PHASE12_EVIDENCE_DIR;
      if (directory) {
        await fs.mkdir(directory, { recursive: true });
        const evidence = {
          method: 'Real HTTP/FSM/Git/Build/Test/storage/replay/analytics/frontend adapters; controlled model and scanner responses.',
          canonicalArtifactPolicy: 'Validated transient V5 files; export is a sanitized projection plus original digest, not a canonical V5.',
          observations: qualificationProjection(observations),
          historical: historicalArtifacts.map(({ version, summary }) => ({ version, schemaVersion: summary.schemaVersion, analytics: summary.analytics })),
          humanBoundaries: humanBoundaries.map(({ scenario, before, after, http, committed }) => ({
            scenario, http, committed, runId: before.metadata.runId,
            beforeAutonomy: before.session.autonomousStatus, afterAutonomy: after.session.autonomousStatus,
            beforeReason: before.session.terminationReason, afterReason: after.session.terminationReason,
            beforeCandidateCount: before.candidates.length, afterCandidateCount: after.candidates.length,
            humanOwner: after.humanFinalization?.owner, finalization: after.session.finalizationStatus
          })),
          denominatorLedger
        };
        const text = JSON.stringify(evidence, null, 2);
        expect(text).not.toMatch(privateExportPattern);
        await fs.writeFile(path.join(directory, 'phase12-qualification-evidence.json'), text + '\n');
      }
    } finally {
      await fastify.close();
    }
  });

  it('Q01 - preserves planned identity and actual FSM records through the golden chain without collisions', () => {
    const ids = observations.map(({ run }) => run.metadata.runId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of observations) {
      expect(item.run.replication).toEqual(item.plannedIdentity);
      expect(item.run.replication).toEqual(item.runtimeIdentity);
      expect(item.artifact.relativePath).toContain(item.run.metadata.runId);
      for (const key of ['coderInvocations', 'technicalAttempts', 'candidates', 'semanticIterations', 'reviewerInvocations'] as const) {
        expect(item.run[key]).toEqual(item.runtimeRecords[key]);
      }
      expect(item.summary.metadata.runId).toBe(item.run.metadata.runId);
    }
  });

  it('Q02 - freezes REPAIR and CREATE inputs, rejects changed fixture identity, and ignores mutated live sources on replay', () => {
    for (const name of ['golden', 'create']) {
      const { run } = find(name);
      const input = replayPresentation(run);
      if (!input.targetSources || !input.testSources) throw new Error('Missing immutable sources.');
      const identity = createFixtureIdentity({ category: run.metadata.category,
        issueSpec: run.experimentProfile.fixture.issueSpec,
        targetSources: input.targetSources, testSources: input.testSources });
      expect(identity).toBe(run.fixtureSnapshot.contentHash);
      const changed = createFixtureIdentity({ category: run.metadata.category, issueSpec: 'A different issue.',
        targetSources: input.targetSources, testSources: input.testSources });
      expect(changed).not.toBe(identity);
      expect(find(name).replayEqual).toBe(true);
      expect(find(name).artifactUnchanged).toBe(true);
    }
  });

  it('Q03 - isolates orchestration treatment with identical first Coder input, model, fixture, gates and explicit limits', () => {
    const baseline = find('baseline-control');
    const multi = find('multi-control');
    expect(baseline.run.fixtureSnapshot).toEqual(multi.run.fixtureSnapshot);
    const { limits: baselineLimits, ...baselineProfile } = baseline.run.experimentProfile;
    const { limits: multiLimits, ...multiProfile } = multi.run.experimentProfile;
    expect(baselineProfile).toEqual(multiProfile);
    expect(baselineLimits.maxTechnicalAttempts).toBe(multiLimits.maxTechnicalAttempts);
    expect(baselineLimits.semanticIterationTarget).toBe(1);
    expect(multiLimits.semanticIterationTarget).toBe(2);
    expect(baseline.requestBodies[0]).toBe(multi.requestBodies[0]);
    expect(baseline.run.reviewerInvocations).toHaveLength(0);
    expect(multi.run.reviewerInvocations).toHaveLength(1);
    expect(baseline.run.semanticIterations).toHaveLength(1);
    expect(multi.run.semanticIterations).toHaveLength(1);
    expect(baseline.run.technicalAttempts).toHaveLength(1);
    expect(multi.run.technicalAttempts).toHaveLength(1);
    expect(view(baseline).oracles).toEqual(view(multi).oracles);
    expect(view(baseline).comparability).toBe(view(multi).comparability);
  });

  it('Q04 - replays autonomous and Human-Augmented artifacts twice without executing any model, Git or Oracle surface', () => {
    for (const item of observations) {
      expect(item.replayEqual).toBe(true);
      expect(item.artifactUnchanged).toBe(true);
      expect(item.callsAfterReplay).toEqual(item.callsBeforeReplay);
    }
    expect(find('golden').run.humanFinalization).toBeUndefined();
    expect(find('human-after-failure').run.session.isHumanAugmented).toBe(true);
  });

  it('Q05 - retains at least sixteen distinct failure paths through artifact, replay, analytics and frontend labels', () => {
    const names = ['model-failure', 'extraction-failure', 'structural-rejection', 'applicability-fail',
      'applicability-error', 'applicability-exception', 'normalization-failure', 'application-failure',
      'stagnation', 'build-fail', 'build-error', 'semgrep-fail', 'semgrep-error',
      'baseline-control', 'budget-exhaustion', 'rollback-failure'];
    expect(names).toHaveLength(16);
    const distinctions = new Set<string>();
    for (const name of names) {
      const item = find(name);
      const analytics = view(item);
      expect(analytics.autonomousSuccess).toBe(false);
      expect(analytics.failureCategory).toBe(item.run.session.failure?.category ?? null);
      expect(analytics.terminationReason).toBe(item.run.session.terminationReason ?? null);
      expect(item.run.session.terminationReason).toEqual(expect.any(String));
      for (const observation of analytics.oracles) expect(oracleLabel(observation.status)).toContain(observation.status);
      distinctions.add(JSON.stringify([analytics.failureCategory, analytics.terminationReason, analytics.oracles]));
    }
    expect(distinctions.size).toBeGreaterThanOrEqual(10);
    expect(find('model-failure').run.coderInvocations[0]?.outcome).toBe('MODEL_FAILURE');
    expect(find('extraction-failure').run.coderInvocations[0]?.outcome).toBe('EXTRACTION_FAILURE');
    expect(find('application-failure').run.session.failure?.category).toBe('PATCH_APPLICATION_FAILURE');
    expect(find('rollback-failure').run.session.failure?.category).toBe('ROLLBACK_FAILURE');
    expect(find('stagnation').run.session.failure?.category).toBe('REFINEMENT_STAGNATION');
    expect(find('structural-rejection').run.technicalGateObservations?.[0]?.structuralViolations)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: 'HUNK_COUNT_MISMATCH' })]));
    expect(find('normalization-failure').run.session.failure?.originalErrorName).toBe('TechnicalGateNormalizationError');
    for (const [name, oracle, status] of [
      ['applicability-fail', 'APPLICABILITY', 'FAIL'],
      ['applicability-error', 'APPLICABILITY', 'EXECUTION_ERROR'],
      ['build-fail', 'BUILD_SYNTAX', 'FAIL'], ['build-error', 'BUILD_SYNTAX', 'EXECUTION_ERROR'],
      ['semgrep-fail', 'SEMGREP', 'FAIL'], ['semgrep-error', 'SEMGREP', 'EXECUTION_ERROR'],
      ['baseline-control', 'FUNCTIONAL_TEST', 'FAIL']
    ]) expect(view(find(name!)).oracles).toContainEqual({ oracle, status });
  });

  it('Q06 - preserves positive, zero and unavailable measurements, all Oracle statuses and Build coverage states', () => {
    const positive = view(find('positive-tokens'));
    expect(positive.metrics.coderTokens).toBe(36);
    expect(positive.metrics.reviewerTokens).toBe(18);
    expect(positive.metrics.tokens).toBe(54);
    expect(view(find('multi-control')).metrics.tokens).toBe(0);
    expect(view(find('unavailable-tokens')).metrics.tokens).toBeNull();
    expect(positive.tokenObservations.CODER.observedInvocations).toBe(2);
    expect(positive.tokenObservations.REVIEWER.observedInvocations).toBe(1);
    const unavailable = view(find('unavailable-tokens'));
    expect(unavailable.tokenObservations.CODER.unavailableInvocations).toBe(2);
    expect(unavailable.tokenObservations.REVIEWER.unavailableInvocations).toBe(1);
    expect(formatTokens(0)).toBe('0 tokens');
    expect(formatTokens(null)).toBe('Unavailable');
    expect(formatDuration(0)).toBe('0 ms');
    expect(formatDuration(null)).toBe('Unavailable');
    expect(formatBoolean(null)).toBe('Unavailable');
    for (const name of ['inferenceDurationMs', 'oracleDurationMs', 'totalDurationMs', 'orchestrationOverheadMs'] as const) {
      expect(positive.metrics[name]).toBeGreaterThan(0);
    }
    expect(view(find('applicability-error')).metrics.oracleDurationMs).toBe(0);
    expect(view(find('applicability-exception')).metrics.oracleDurationMs).toBeNull();
    expect(view(find('applicability-exception')).metrics.reviewerInferenceDurationMs).toBe(0);
    const states = observations.flatMap((record) => view(record).oracles.map((item) => item.status));
    expect(new Set(states)).toEqual(new Set(['PASS', 'FAIL', 'NOT_AVAILABLE', 'EXECUTION_ERROR', 'BLOCKED']));
    const coverage = observations.flatMap((record) => view(record).buildCoverage);
    expect(new Set(coverage)).toEqual(new Set(['COMPLETE', 'INCOMPLETE', 'UNAVAILABLE']));
    expect(view(find('coverage-unavailable')).oracles).toContainEqual({ oracle: 'BUILD_SYNTAX', status: 'PASS' });
    for (const item of observations) {
      const metrics = view(item).metrics;
      expect(metrics.coderInvocations).toBe(item.run.coderInvocations.length);
      expect(metrics.reviewerInvocations).toBe(item.run.reviewerInvocations.length);
      expect(metrics.technicalAttempts).toBe(item.run.technicalAttempts.length);
      expect(metrics.candidates).toBe(item.run.candidates.length);
      expect(metrics.semanticIterations).toBe(item.run.semanticIterations.length);
    }
  });

  it('Q07 - keeps autonomous success separate from successful, failed and committed-but-unpersisted human work', () => {
    expect(view(find('golden')).autonomousSuccess).toBe(true);
    expect(view(find('baseline-control')).humanAugmented).toBe(false);
    for (const name of ['human-after-failure', 'human-no-candidate']) {
      const item = find(name);
      expect(view(item).autonomousSuccess).toBe(false);
      expect(view(item).humanAugmented).toBe(true);
      expect(item.run.humanFinalization?.owner).toBe('HUMAN');
    }
    expect(find('human-no-candidate').run.candidates).toEqual([]);
    expect(view(find('human-precommit-failure')).humanAugmented).toBe(false);
    expect(view(find('human-postcommit-io')).humanAugmented).toBe(false);
    expect(humanBoundaries.map((item) => item.http)).toEqual([200, 200, 422, 500]);
    expect(humanBoundaries.at(-1)?.committed).toBe(true);
  });

  it('Q08 - reads V1-V4 and pre8C/8C/8D without manufacturing V5 counters or comparative eligibility', () => {
    expect(historical.map((item) => item.schemaVersion)).toEqual([1, 2, 3, 4]);
    for (const item of historical) {
      expect(item.analytics?.metrics.candidates).toBeNull();
      expect(item.analytics?.metrics.technicalAttempts).toBeNull();
    }
    expect(historical[0]!.analytics?.comparability).toBe('UNKNOWN');
    expect(historicalArtifacts.find((item) => item.version === 'V5-pre8C')?.summary.analytics).toBeDefined();
    expect(find('golden').run.observationVersion).toBe(1);
    expect(find('human-no-candidate').run.humanFinalization?.owner).toBe('HUMAN');
    const comparison = aggregateAnalytics(historical, true);
    expect(comparison.metrics.candidates.denominator).toBe(0);
    expect(comparison.metrics.candidates.excluded).toBe(4);
  });

  it('Q09 - independently reconstructs all numerical, autonomous, human and Oracle denominators from individual observations', () => {
    const dataset = [...observations.map((record) => record.summary), ...historical];
    expect(new Set(dataset.map((item) => item.metadata.runId)).size).toBe(dataset.length);
    for (const comparative of [false, true]) {
      const aggregate = aggregateAnalytics(dataset, comparative);
      const compare = (name: string, values: readonly (number | null)[], actual: AnalyticsMetric, rate: boolean) => {
        const included = values.filter((value): value is number => value !== null);
        const numerator = included.reduce((sum, value) => sum + value, 0);
        const expected = { population: values.length, included: included.length, excluded: values.length - included.length,
          numerator, denominator: included.length, value: included.length ? numerator / included.length * (rate ? 100 : 1) : null };
        denominatorLedger.push({ metric: name, comparative, expected, actual });
        const { numerator: expectedSum, value: expectedValue, ...expectedCounts } = expected;
        expect(actual).toMatchObject(expectedCounts);
        expect(actual.numerator).toBeCloseTo(expectedSum, 8);
        if (expectedValue === null) expect(actual.value).toBeNull();
        else expect(actual.value).toBeCloseTo(expectedValue, 8);
      };
      for (const name of NUMERIC_METRICS) {
        const values = dataset.map((item) => {
          const analytics = item.analytics;
          if (!analytics) throw new Error('Dataset row lacks normalized analytics.');
          if (comparative && analytics.comparability !== 'COMPARABLE') return null;
          if (name === 'successfulTokens' && !analytics.autonomousSuccess) return null;
          if (name === 'verifiedTokens' && !item.metadata.candidateVerified) return null;
          return analytics.metrics[name];
        });
        compare(name, values, aggregate.metrics[name], false);
      }
      for (const [name, metric] of [['autonomousSuccess', aggregate.autonomousSuccess],
        ['humanAugmented', aggregate.humanAugmented]] as const) {
        const values = dataset.map((item) => {
          const analytics = item.analytics!;
          if (comparative && analytics.comparability !== 'COMPARABLE') return null;
          const value = analytics[name];
          return value === null ? null : Number(value);
        });
        compare(name, values, metric, true);
      }
      for (const [oracle, ledger] of Object.entries(aggregate.oracles)) {
        const values = dataset.flatMap((item) => item.analytics!.oracles.filter((result) => result.oracle === oracle)
          .map((result) => comparative && item.analytics!.comparability !== 'COMPARABLE' ? null :
            result.status === 'PASS' ? 1 : result.status === 'FAIL' ? 0 : null));
        compare(`${oracle}.passRate`, values, ledger.passRate, true);
      }
    }
  });

  it('Q10 - redacts both Windows fixture root spellings without changing source evidence', () => {
    const golden = find('golden');
    const fixtureRoot = 'C:\\Users\\QUALIF~1\\Temp\\fixture';
    const canonicalFixtureRoot = 'C:\\Users\\qualification-user\\Temp\\fixture';
    const terminationReason = `original: ${fixtureRoot}\\repository; resolved: ${canonicalFixtureRoot}\\repository`;
    const session = { ...golden.run.session, terminationReason };
    const observation = { ...golden, fixtureRoot, canonicalFixtureRoot, run: { ...golden.run, session } };

    expect(qualificationProjection([observation])).toEqual([expect.objectContaining({
      outcome: expect.objectContaining({
        terminationReason: 'original: <fixture>\\repository; resolved: <fixture>\\repository'
      })
    })]);
    expect(session.terminationReason).toBe(terminationReason);
  });

  it('Q10 - provides a privacy-safe regenerable scientific package without claiming full prompt or model binary reproducibility', () => {
    const projection = qualificationProjection(observations);
    const text = JSON.stringify(projection);
    const privateControl = path.win32.join('C:\\', 'Users', 'qualification-user', 'fixture');
    expect(privateControl).toMatch(privateExportPattern);
    expect(JSON.stringify({ privateControl })).toMatch(privateExportPattern);
    expect(text).not.toMatch(privateExportPattern);
    expect(JSON.stringify(qualificationProjection(observations))).toBe(text);
    expect(text).not.toContain('requestBodies');
    const golden = find('golden');
    expect(golden.run.experimentProfile.runtimeIdentity.identityObserved).toBe(true);
    expect(golden.run.experimentProfile.promptProfileId).toEqual(expect.any(String));
    expect(golden.run.experimentProfile.modelConfig.modelName).toBe('closure-model');
    expect(golden.artifact.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(path.isAbsolute(golden.artifact.relativePath)).toBe(false);
    expect(projection).toHaveLength(observations.length);
  });
});
