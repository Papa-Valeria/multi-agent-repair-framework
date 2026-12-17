import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { buildAuthoritativePairs } from '../src/analytics/AuthoritativePairing.js';
import { fastify } from './helpers/PlannedV5Execution.js';
import { createPairedV5Execution, type PairedV5Execution } from './helpers/PairedV5Execution.js';

describe('Phase 13 identity convention before paired statistics', () => {
  let fixture: PairedV5Execution;
  beforeAll(async () => { await fastify.ready(); fixture = await createPairedV5Execution(); }, 120_000);
  afterAll(async () => { if (fixture) await fixture.runtime.cleanup(); await fastify.close(); });

  it('keeps ordinary frozen SINGLE_TREATMENT runs unpairable', () => {
    const groups = buildAuthoritativePairs(fixture.singleton);
    expect(groups.map((group) => group.completeness).sort()).toEqual(['BASELINE_ONLY', 'MULTI_AGENT_ONLY']);
    for (const field of ['experimentId', 'blockId', 'replicateId'] as const) {
      expect(fixture.singleton[0]!.replication[field]).not.toBe(fixture.singleton[1]!.replication[field]);
    }
  });

  it('pairs only treatments intentionally assigned a shared Phase 13 identity before real FSM execution', () => {
    const groups = buildAuthoritativePairs(fixture.pair);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ completeness: 'COMPLETE', pairingKind: 'V5_AUTHORITATIVE',
      comparability: 'COMPARABLE', exclusionReasons: [] });
    expect(groups[0]!.members.map((member) => member.treatmentOrder)).toEqual([1, 2]);
    expect(fixture.pair.map((run) => run.replication)).toEqual(fixture.plans.map((plan) => plan.replication));
  });
});
