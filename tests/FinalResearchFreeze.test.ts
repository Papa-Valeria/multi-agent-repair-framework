import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';
import { aggregateAnalytics } from '../src/analytics/AnalyticsSemantics.js';
import { aggregateAuthoritativePairing, type PairingInput } from '../src/analytics/PairedAnalytics.js';
import { RunSummaryDetails } from '../client/src/components/RunDetails.js';
import { AuthoritativePairingDisplay, formatPairedDifference } from '../client/src/components/AuthoritativePairingDisplay.js';
import { formatTokens, replayPresentation } from '../client/src/utils/semanticDisplay.js';
import { createPlannedExecution, fastify } from './helpers/PlannedV5Execution.js';
import { createPairedV5Execution } from './helpers/PairedV5Execution.js';
import { assertExportSafe, canonicalInventory, excludedFreezeFiles, finalFreezeSchema, includedInFreeze,
  inventoryEntrySchema, inventoryHash, relativeFreezePath, researchInventory, sha256,
  validateFinalFreeze, verifyEvidenceIndex, type FinalFreeze } from './helpers/ResearchFreeze.js';

const root = process.cwd();
const lockHash = 'd7f6528f0535483931e8082b1367220ac10628993ef2add84fdc9e479a1f699e';
async function persistedInventory() {
  const value: unknown = JSON.parse(await fs.readFile(path.join(root, 'docs', 'FINAL_WORKTREE_MANIFEST.json'), 'utf8'));
  return z.object({ files: z.array(inventoryEntrySchema) }).parse(value).files;
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}
// Schema controls are not execution evidence; actual campaigns are recorded only after completion.
function manifestControl(): FinalFreeze {
  return {
    freezeVersion: 1, createdAt: '2026-11-18T00:00:00.000Z', headCommit: 'a'.repeat(40),
    branch: 'controlled-unit-fixture', worktreeState: 'DIRTY', fileManifestHash: '0'.repeat(64), packageLockHash: lockHash,
    environment: { os: 'Windows_NT', release: 'controlled', platform: 'win32', arch: 'x64',
      node: '22', npm: '10', typescript: '5', jest: '29', vite: '5', git: '2', python: '3', semgrep: '1' },
    schemaVersion: 5, observationVersion: { current: 1, absent: 'FROZEN_PRE_AMENDMENT_V5' },
    testCampaign: (['RUN_A', 'RUN_B', 'RUN_C'] as const).map((name) => ({
      name, command: 'controlled schema fixture', status: 'PASS', suites: 1, tests: 1,
      failedSuites: 0, failures: 0, skipped: 0, pending: 0, todo: 0, openHandles: 0,
      lifecycleErrors: 0, runtimeSeconds: 1, ...(name === 'RUN_C' ? { seed: 20261117 } : {})
    })),
    buildCampaign: [{ command: 'npm run build', status: 'PASS', exitCode: 0 },
      { command: 'npm run build:client', status: 'PASS', exitCode: 0 }],
    qualification: Array.from({ length: 10 }, (_, index) => ({ id: `Q${String(index + 1).padStart(2, '0')}`, status: 'PASS' })),
    phases: Array.from({ length: 14 }, (_, index) => ({ phase: index + 1, status: 'COMPLETE' })),
    pairing: { status: 'PASS', convention: 'PHASE_13_INTENTIONAL_SHARED_IDENTITY',
      deltaDirection: 'MULTI_AGENT_MINUS_BASELINE', singletonUnpaired: true,
      legacyKind: 'LEGACY_HEURISTIC', inferentialStatistics: false, causalClaim: false },
    knownLimitations: Array.from({ length: 9 }, (_, index) => `Declared unit limitation ${index + 1}`),
    evidenceFiles: Array.from({ length: 7 }, (_, index) => `docs/control-${index}.json`)
  };
}
async function artifactBytes(directory: string) {
  const files = (await fs.readdir(directory)).filter((name) => name.endsWith('.json')).sort();
  return Promise.all(files.map(async (name) => [name, await fs.readFile(path.join(directory, name), 'utf8')]));
}

describe('Final research freeze integrity (schema controls and real vertical evidence)', () => {
  beforeAll(async () => { await fastify.ready(); });
  afterAll(async () => { await fastify.close(); });

  it('validates the final freeze manifest schema without accepting undeclared fields', () => {
    expect(validateFinalFreeze(manifestControl())).toEqual(manifestControl());
    expect(() => validateFinalFreeze({ ...manifestControl(), hiddenDefault: true })).toThrow();
  });
  it('canonicalizes the persisted inventory independently of input order without mutation', async () => {
    const entries = freeze(await persistedInventory());
    expect(canonicalInventory(entries)).toBe(canonicalInventory([...entries].reverse()));
  });
  it('uses the declared SHA256 canonical inventory digest', async () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const entries = await persistedInventory();
    expect(inventoryHash(entries)).toBe(sha256(canonicalInventory(entries)));
  });
  it('excludes generated paths but includes every source path from the persisted inventory', async () => {
    for (const name of ['dist/index.js', 'node_modules/x.js', 'coverage/a.json', '.copilot/state.json', 'temp/probe.js']) {
      expect(includedInFreeze(name)).toBe(false);
    }
    const entries = await persistedInventory();
    const sources = [...new Set(execFileSync('git', ['--no-pager', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      { cwd: root, encoding: 'utf8' }).split('\0').filter((name) => /^(?:src|client\/src|tests)\//.test(name)))].sort();
    expect(entries.filter((entry) => /^(?:src|client\/src|tests)\//.test(entry.relativePath))
      .map((entry) => entry.relativePath).sort()).toEqual(sources);
    expect(entries.length).toBeGreaterThan(221);
  });
  it('requires normalized relative paths without traversal or drive letters', () => {
    for (const name of ['/absolute', '../outside', 'src/../file', 'C:\\absolute', 'src\\file', 'src//file']) {
      expect(relativeFreezePath(name)).toBe(false);
      expect(() => inventoryEntrySchema.parse({ relativePath: name, sha256: '0'.repeat(64), category: 'TEST' })).toThrow();
    }
  });
  it('rejects credential-shaped exported values without revealing their contents', () => {
    for (const value of ['sk-' + 'a'.repeat(32), 'Bearer ' + 'b'.repeat(32), 'postgres://name:password@host/db']) {
      expect(() => assertExportSafe({ value })).toThrow('Export contains');
    }
    expect(() => assertExportSafe({ note: 'Controlled local endpoint; no credential persisted.' })).not.toThrow();
  });
  it('rejects private absolute home and temporary paths', () => {
    for (const value of ['C:' + '\\Users\\' + 'example\\private', '/home/' + 'example/private', '/tmp/' + 'probe']) {
      expect(() => assertExportSafe({ value })).toThrow();
    }
  });
  it('freezes schemaVersion 5 and the observationVersion 1 compatibility policy', () => {
    expect(() => validateFinalFreeze({ ...manifestControl(), schemaVersion: 6 })).toThrow();
    expect(() => validateFinalFreeze({ ...manifestControl(), observationVersion: { current: 2 } })).toThrow();
  });
  it('requires exactly Q01-Q10 with PASS status', () => {
    const control = manifestControl();
    expect(() => validateFinalFreeze({ ...control, qualification: control.qualification.slice(1) })).toThrow();
    expect(() => validateFinalFreeze({ ...control, qualification: control.qualification.map((item) => ({ ...item, status: 'FAIL' })) })).toThrow();
  });
  it('requires the authorized Phase13 pairing convention and unpaired singleton boundary', () => {
    const control = manifestControl();
    expect(() => validateFinalFreeze({ ...control, pairing: { ...control.pairing, singletonUnpaired: false } })).toThrow();
    expect(() => validateFinalFreeze({ ...control, pairing: { ...control.pairing, convention: 'HEURISTIC' } })).toThrow();
  });
  it('requires both canonical successful build records', () => {
    expect(() => validateFinalFreeze({ ...manifestControl(), buildCampaign: [] })).toThrow();
    expect(() => validateFinalFreeze({ ...manifestControl(), buildCampaign: manifestControl().buildCampaign.map((item) => ({ ...item, exitCode: 1 })) })).toThrow();
  });
  it('requires three complete PASS records with no failed, skipped or pending tests', () => {
    const control = manifestControl();
    for (const field of ['failures', 'skipped', 'pending', 'todo', 'openHandles']) {
      expect(() => validateFinalFreeze({ ...control, testCampaign: control.testCampaign.map((run) => ({ ...run, [field]: 1 })) })).toThrow();
    }
  });
  it('requires the randomized full run and seed 20261117', () => {
    const control = manifestControl();
    expect(() => validateFinalFreeze({ ...control, testCampaign: control.testCampaign.map((run) => ({ ...run, seed: 1 })) })).toThrow();
  });
  it('anchors the dependency graph to the captured package-lock SHA256', async () => {
    expect(sha256(await fs.readFile(path.join(root, 'package-lock.json')))).toBe(lockHash);
    expect(() => validateFinalFreeze({ ...manifestControl(), packageLockHash: 'invalid' })).toThrow();
  });
  it('requires complete environment fields without machine-private values', () => {
    const { git: _git, ...environment } = manifestControl().environment;
    expect(() => validateFinalFreeze({ ...manifestControl(), environment })).toThrow();
    expect(() => assertExportSafe(manifestControl().environment)).not.toThrow();
  });
  it('validates real historical evidence hashes and rejects drift', async () => {
    const names = ['docs/PHASE_12_FINAL_REPORT.md', 'docs/PHASE_12_EVIDENCE_LEDGER.json',
      'docs/PHASE_13_FINAL_REPORT.md', 'docs/PHASE_13_EVIDENCE_LEDGER.json'];
    const entries = await Promise.all(names.map(async (relativePath) => ({
      relativePath, sha256: sha256(await fs.readFile(path.join(root, ...relativePath.split('/'))))
    })));
    await expect(verifyEvidenceIndex(root, entries)).resolves.toBeUndefined();
    await expect(verifyEvidenceIndex(root, entries.map((item) => ({ ...item, sha256: '0'.repeat(64) })))).rejects.toThrow('Evidence drift');
  });
  it('excludes recursive manifest/report/index edges and duplicate inventory paths', async () => {
    for (const name of excludedFreezeFiles) expect(includedInFreeze(name)).toBe(false);
    await expect(verifyEvidenceIndex(root, [{ relativePath: 'docs/FINAL_EVIDENCE_INDEX.json', sha256: '0'.repeat(64) }])).rejects.toThrow('Recursive');
    const entries = await persistedInventory();
    expect(() => canonicalInventory([...entries, entries[0]!])).toThrow('Duplicate');
  });
  it('requires all frozen phases 1-13 and the completed final phase without duplicates', () => {
    const control = manifestControl();
    expect(() => validateFinalFreeze({ ...control, phases: control.phases.slice(1) })).toThrow();
    expect(() => validateFinalFreeze({ ...control, phases: control.phases.map(() => ({ phase: 1, status: 'COMPLETE' })) })).toThrow();
  });
  it('preserves zero/unavailable vertically and leaves stored artifact bytes unchanged', async () => {
    for (const available of [true, false]) {
      const runtime = await createPlannedExecution({ tokensAvailable: available });
      try {
        expect((await runtime.execute(`freeze-usage-${available}`)).statusCode).toBe(200);
        const before = await artifactBytes(runtime.artifacts);
        const summaries = freeze(await runtime.storage.listRuns());
        const summary = summaries[0]!;
        const run = await runtime.storage.getRun(summary.metadata.runId);
        if (run?.schemaVersion !== 5 || !summary.analytics) throw new Error('Missing vertical V5 observation.');
        freeze(run);
        const calls = runtime.calls();
        expect(await runtime.storage.getRun(summary.metadata.runId)).toEqual(run);
        expect(replayPresentation(run)).toEqual(replayPresentation(run));
        expect(aggregateAnalytics(summaries)).toEqual(aggregateAnalytics(summaries));
        const first = await runtime.storage.getAggregatedMetrics();
        expect(await runtime.storage.getAggregatedMetrics()).toEqual(first);
        expect(first.analytics?.metrics.tokens.value).toBe(available ? 0 : null);
        expect(first.analytics?.metrics.tokens.denominator).toBe(available ? 1 : 0);
        expect(formatTokens(summary.analytics.metrics.tokens)).toBe(available ? '0 tokens' : 'Unavailable');
        const html = renderToStaticMarkup(React.createElement(RunSummaryDetails, { run: summary }));
        expect(html).toContain(available ? 'Total: 0 tokens' : 'Total: Unavailable');
        expect(html).toBe(renderToStaticMarkup(React.createElement(RunSummaryDetails, { run: summary })));
        expect(await artifactBytes(runtime.artifacts)).toEqual(before);
        expect(runtime.calls()).toEqual(calls);
      } finally { await runtime.cleanup(); }
    }
  }, 120_000);
  it('preserves autonomous failure through real HUMAN success, read, frontend and paired analysis', async () => {
    const fixture = await createPairedV5Execution();
    try {
      const normalized = async (): Promise<PairingInput[]> => {
        const summaries = await fixture.runtime.storage.listRuns();
        return Promise.all(fixture.pair.map(async (source) => {
          const run = await fixture.read(source.metadata.runId);
          const analytics = summaries.find((item) => item.metadata.runId === source.metadata.runId)?.analytics;
          if (!analytics) throw new Error('Missing actual paired analytics.');
          return { run, analytics };
        }));
      };
      const original = aggregateAuthoritativePairing(freeze(await normalized()));
      const human = await fixture.finalizeBaseline();
      const inputs = freeze(await normalized());
      const after = aggregateAuthoritativePairing(inputs);
      const baseline = inputs.find((item) => item.run.metadata.mode === 'BASELINE')!;
      expect(baseline.analytics.autonomousSuccess).toBe(false);
      expect(baseline.analytics.humanAugmented).toBe(true);
      expect(human.humanFinalization?.owner).toBe('HUMAN');
      expect(after.autonomous).toEqual(original.autonomous);
      expect(after.pairs.map((pair) => pair.authoritativePairKey)).toEqual(original.pairs.map((pair) => pair.authoritativePairKey));
      expect(aggregateAuthoritativePairing([...inputs].reverse())).toEqual(after);
      const before = await artifactBytes(fixture.runtime.artifacts);
      const calls = fixture.runtime.calls();
      const summary = (await fixture.runtime.storage.listRuns()).find((item) => item.metadata.runId === human.metadata.runId)!;
      const html = renderToStaticMarkup(React.createElement(RunSummaryDetails, { run: freeze(summary) }));
      expect(html).toContain('Human-Augmented: Yes');
      expect(html).toContain('Autonomous: Unresolved');
      expect(html).not.toContain('Autonomous: Succeeded');
      const pairedHtml = renderToStaticMarkup(React.createElement(AuthoritativePairingDisplay, { report: freeze(after) }));
      expect(pairedHtml).toContain('MULTI_AGENT_ONLY_SUCCESS: 1');
      expect(await fixture.read(human.metadata.runId)).toEqual(human);
      expect(await artifactBytes(fixture.runtime.artifacts)).toEqual(before);
      expect(fixture.runtime.calls()).toEqual(calls);
    } finally { await fixture.runtime.cleanup(); }
  }, 120_000);
  it('freezes signed delta direction and zero-denominator unavailable presentation', () => {
    const control = manifestControl();
    expect(() => validateFinalFreeze({ ...control, pairing: { ...control.pairing, deltaDirection: 'BASELINE_MINUS_MULTI_AGENT' } })).toThrow();
    expect(formatPairedDifference(0)).toBe('0');
    expect(formatPairedDifference(null)).toBe('Unavailable');
    expect(formatPairedDifference(-20)).toBe('-20');
  });
  it('keeps legacy convenience pairing distinct from authoritative V5', () => {
    const control = manifestControl();
    expect(() => validateFinalFreeze({ ...control, pairing: { ...control.pairing, legacyKind: 'V5_AUTHORITATIVE' } })).toThrow();
  });
  it('rejects inferential or causal claims in the freeze contract', () => {
    const control = manifestControl();
    expect(() => validateFinalFreeze({ ...control, pairing: { ...control.pairing, inferentialStatistics: true } })).toThrow();
    expect(() => validateFinalFreeze({ ...control, pairing: { ...control.pairing, causalClaim: true } })).toThrow();
  });
  it('rebuilds the persisted worktree inventory deterministically without drift', async () => {
    const persisted: unknown = JSON.parse(await fs.readFile(path.join(root, 'docs', 'FINAL_WORKTREE_MANIFEST.json'), 'utf8'));
    const schema = finalFreezeSchema.shape.fileManifestHash;
    if (typeof persisted !== 'object' || persisted === null || !('files' in persisted) || !('fileManifestHash' in persisted)) {
      throw new Error('Missing persisted worktree inventory.');
    }
    const generated = await researchInventory(root);
    expect(persisted.files).toEqual(generated);
    expect(schema.parse(persisted.fileManifestHash)).toBe(inventoryHash(generated));
    expect(await researchInventory(root)).toEqual(generated);
    const actual = validateFinalFreeze(JSON.parse(await fs.readFile(path.join(root, 'docs', 'FINAL_FREEZE_MANIFEST.json'), 'utf8')));
    const index = z.object({
      indexVersion: z.literal(1), createdAt: z.string().datetime(), fileManifestHash: schema,
      nonrecursivePolicy: z.string().min(1),
      items: z.array(z.object({
        relativePath: z.string().refine(relativeFreezePath), sha256: schema, purpose: z.string().min(1)
      }).strict()).length(9)
    }).strict().parse(JSON.parse(await fs.readFile(path.join(root, 'docs', 'FINAL_EVIDENCE_INDEX.json'), 'utf8')));
    expect(actual.fileManifestHash).toBe(inventoryHash(generated));
    expect(index.fileManifestHash).toBe(actual.fileManifestHash);
    expect(new Set(actual.evidenceFiles).size).toBe(actual.evidenceFiles.length);
    expect(index.items.map((item) => item.relativePath).sort()).toEqual([
      ...actual.evidenceFiles.filter((name) => name !== 'docs/FINAL_EVIDENCE_INDEX.json'),
      'docs/FINAL_FREEZE_MANIFEST.json'
    ].sort());
    await expect(verifyEvidenceIndex(root, index.items)).resolves.toBeUndefined();
  }, 120000);
});
