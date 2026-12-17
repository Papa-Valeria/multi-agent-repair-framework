import { expect, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { TelemetryStorage } from '../../src/telemetry/TelemetryStorage.js';
import type { RefinementFSM } from '../../src/orchestration/RefinementFSM.js';
import type { RunSummary } from '../../src/types/analytics.js';
import type { WorkbenchSessionState } from '../../src/types/domain.js';
import { CONFIG_FINGERPRINT_V1, type StoredRunV5 } from '../../src/types/experimentV5.js';
import {
  autonomousLabel, oracleLabel, replayPresentation
} from '../../client/src/utils/semanticDisplay.js';
import { createPlannedExecution, fastify, type PlannedExecution } from './PlannedV5Execution.js';

export interface QualificationObservation {
  name: string;
  run: StoredRunV5;
  summary: RunSummary;
  artifact: { relativePath: string; sha256: string };
  initialHead: string;
  plannedIdentity: StoredRunV5['replication'];
  runtimeIdentity: StoredRunV5['replication'];
  runtimeRecords: ReturnType<RefinementFSM['getV5RuntimeRecords']>;
  requestBodies: string[];
  callsBeforeReplay: number[];
  callsAfterReplay: number[];
  replayEqual: boolean;
  artifactUnchanged: boolean;
  fixtureRoot: string;
  canonicalFixtureRoot: string;
}

export async function readQualificationV5(runtime: PlannedExecution, runId: string): Promise<StoredRunV5> {
  const run = await runtime.storage.getRun(runId);
  if (run?.schemaVersion !== 5) throw new Error('Qualification requires a canonical runtime-produced V5.');
  return run;
}

export async function qualifyExecution(
  name: string,
  options: Parameters<typeof createPlannedExecution>[0] = {},
  configure?: (runtime: PlannedExecution) => Promise<void> | void,
  afterExecution?: (runtime: PlannedExecution, run: StoredRunV5) => Promise<void>
): Promise<QualificationObservation> {
  const runtime = await createPlannedExecution(options);
  try {
    await configure?.(runtime);
    const initialHead = (await runtime.git('rev-parse', 'HEAD')).stdout.trim();
    const taskId = name === 'baseline-control' || name === 'multi-control'
      ? 'qualification-treatment-control' : `qualification-${name}`;
    const response = await runtime.execute(taskId);
    expect(response.statusCode).toBe(200);
    const id = response.json<WorkbenchSessionState>().runId;
    if (!id) throw new Error('The execute route did not return its assigned run identity.');
    const first = await readQualificationV5(runtime, id);
    await afterExecution?.(runtime, first);
    const run = await readQualificationV5(runtime, id);
    const files = (await fs.readdir(runtime.artifacts)).filter((file) => file.endsWith('.json') && file.includes(id));
    expect(files).toHaveLength(1);
    const artifactPath = path.join(runtime.artifacts, files[0]!);
    const bytes = await fs.readFile(artifactPath, 'utf8');
    const context = runtime.inputs[0]?.context;
    const records = runtime.records.mock.results[0];
    const replication = runtime.replication.mock.results[0];
    if (!context?.plannedReplicationIdentity || records?.type !== 'return' ||
      replication?.type !== 'return' || !replication.value) {
      throw new Error('Missing pre-execution identity or real FSM materialization records.');
    }
    const requestBodies = jest.mocked(globalThis.fetch).mock.calls
      .filter(([, init]) => init?.method === 'POST')
      .map(([, init]) => {
        if (typeof init?.body !== 'string') throw new Error('Expected the observed JSON model request.');
        return init.body;
      });
    const callsBeforeReplay = runtime.calls();
    for (const target of runtime.payload.targetFiles) {
      await fs.mkdir(path.dirname(path.join(runtime.repository, target)), { recursive: true });
      await fs.writeFile(path.join(runtime.repository, target), 'LIVE INPUT MUTATED AFTER EXECUTION\n');
    }
    await fs.writeFile(path.join(runtime.repository, 'tests', 'test_target.js'), 'LIVE TEST MUTATED\n');
    const originalGetRun = TelemetryStorage.prototype.getRun;
    jest.spyOn(TelemetryStorage.prototype, 'getRun').mockImplementation((runId) =>
      originalGetRun.call(runtime.storage, runId));
    const replay1 = await fastify.inject({ method: 'GET', url: `/api/experiments/${id}` });
    const replay2 = await fastify.inject({ method: 'GET', url: `/api/experiments/${id}` });
    expect(replay1.statusCode).toBe(200);
    expect(replay2.statusCode).toBe(200);
    expect(replay1.json()).toEqual(run);
    expect(replay2.json()).toEqual(run);
    const presentation = replayPresentation(run);
    expect(presentation.targetSources).toEqual(context.targetSources);
    expect(presentation.testSources).toEqual(context.testSources);
    expect(presentation.modelConfig).toEqual(run.experimentProfile.modelConfig);
    const history = await runtime.storage.listRuns();
    const summary = history.find((item) => item.metadata.runId === id);
    if (!summary?.analytics) throw new Error('The canonical artifact is missing from normalized analytics.');
    const aggregate = await runtime.storage.getAggregatedMetrics();
    expect(aggregate.pairedTasks).toEqual([]);
    expect(aggregate.comparison?.v5Pairing).toBe('DEFERRED_PHASE_13');
    expect(runtime.calls()).toEqual(callsBeforeReplay);
    expect(await fs.readFile(artifactPath, 'utf8')).toBe(bytes);
    expect(run.session.initialHead).toBe(initialHead);
    expect(run.replication).toEqual(context.plannedReplicationIdentity);
    expect(run.replication).toEqual(replication.value);
    expect(CONFIG_FINGERPRINT_V1(run.experimentProfile.configFingerprintPayload))
      .toBe(run.experimentProfile.configFingerprint);
    return {
      name, run, summary,
      artifact: { relativePath: path.join('artifacts', files[0]!), sha256: createHash('sha256').update(bytes).digest('hex') },
      initialHead, plannedIdentity: context.plannedReplicationIdentity, runtimeIdentity: replication.value,
      runtimeRecords: records.value, requestBodies, callsBeforeReplay, callsAfterReplay: runtime.calls(),
      replayEqual: JSON.stringify(replay1.json()) === JSON.stringify(replay2.json()),
      artifactUnchanged: await fs.readFile(artifactPath, 'utf8') === bytes,
      fixtureRoot: runtime.root,
      canonicalFixtureRoot: path.dirname(await fs.realpath(runtime.repository))
    };
  } finally {
    await runtime.cleanup();
  }
}

export function qualificationProjection(observations: readonly QualificationObservation[]) {
  return observations.map((observation) => {
    const { run, summary } = observation;
    const projection = {
      kind: 'SANITIZED_SCIENTIFIC_PROJECTION_NOT_CANONICAL_V5',
      scenario: observation.name, canonicalArtifactRetained: false,
      artifact: observation.artifact, metadata: run.metadata, replication: run.replication,
      experimentProfile: run.experimentProfile, fixtureSnapshot: run.fixtureSnapshot,
      initialHead: observation.initialHead,
      outcome: {
        autonomousStatus: run.session.autonomousStatus, failure: run.session.failure,
        terminationReason: run.session.terminationReason,
        finalizationStatus: run.session.finalizationStatus, humanAugmented: run.session.isHumanAugmented,
        humanFinalization: run.humanFinalization
      },
      measurements: summary.analytics,
      counts: {
        coderInvocations: run.coderInvocations.length, reviewerInvocations: run.reviewerInvocations.length,
        technicalAttempts: run.technicalAttempts.length, candidates: run.candidates.length,
        semanticIterations: run.semanticIterations.length
      },
      technicalGateObservations: run.technicalGateObservations,
      semanticIterations: run.semanticIterations,
      frontend: {
        autonomous: autonomousLabel(run.session.autonomousStatus),
        oracles: summary.analytics?.oracles.map((item) => ({ ...item, label: oracleLabel(item.status) }))
      },
      checks: {
        fingerprintMatches: CONFIG_FINGERPRINT_V1(run.experimentProfile.configFingerprintPayload) ===
          run.experimentProfile.configFingerprint,
        replayEqual: observation.replayEqual, artifactUnchanged: observation.artifactUnchanged,
        callsBeforeReplay: observation.callsBeforeReplay, callsAfterReplay: observation.callsAfterReplay
      }
    };
    const text = JSON.stringify(projection, (_key, value: unknown) => typeof value === 'string'
      ? value.replaceAll(observation.fixtureRoot, '<fixture>')
        .replaceAll(observation.canonicalFixtureRoot, '<fixture>')
        .replaceAll(process.execPath, '<node-executable>')
      : value);
    const sanitized: unknown = JSON.parse(text);
    return sanitized;
  });
}
