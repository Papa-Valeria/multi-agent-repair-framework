import { isDeepStrictEqual } from 'node:util';
import { assertReplicationIdentity } from '../experiments/ReplicationExecutionPlan.js';
import type { StoredRunV5 } from '../types/experimentV5.js';

export type PairCompleteness = 'COMPLETE' | 'BASELINE_ONLY' | 'MULTI_AGENT_ONLY' |
  'DUPLICATE_TREATMENT' | 'IDENTITY_MISMATCH';
export type PairExclusion = 'DUPLICATE_RUN_ID' | 'DUPLICATE_TREATMENT' | 'MISSING_TREATMENT' |
  'TREATMENT_ORDER_CONFLICT' | 'FIXTURE_MISMATCH' | 'TASK_MISMATCH' | 'CATEGORY_MISMATCH' |
  'CONFIG_MISMATCH' | 'RUN_NOT_COMPARABLE';

export interface AuthoritativePair {
  readonly authoritativePairKey: string;
  readonly pairingKind: 'V5_AUTHORITATIVE';
  readonly convention: 'PHASE_13_INTENTIONAL_SHARED_IDENTITY';
  readonly experimentId: string;
  readonly blockId: string;
  readonly replicateId: string;
  readonly completeness: PairCompleteness;
  readonly comparability: 'COMPARABLE' | 'NON_COMPARABLE' | 'NOT_APPLICABLE';
  readonly exclusionReasons: readonly PairExclusion[];
  readonly members: readonly {
    readonly runId: string;
    readonly mode: StoredRunV5['metadata']['mode'];
    readonly treatmentOrder: number;
  }[];
}

export const authoritativePairKey = (run: StoredRunV5): string =>
  JSON.stringify([run.replication.experimentId, run.replication.blockId, run.replication.replicateId]);

// Phase 13 opt-in convention; the frozen singleton planner does not create shared identities.
export function buildAuthoritativePairs(runs: readonly StoredRunV5[]): AuthoritativePair[] {
  const identities = new Map<string, number>();
  const groups = new Map<string, StoredRunV5[]>();
  for (const run of runs) {
    if (run.schemaVersion !== 5) throw new TypeError('Authoritative pairing requires validated V5 artifacts.');
    assertReplicationIdentity(run.replication);
    if (run.metadata.mode !== 'BASELINE' && run.metadata.mode !== 'MULTI_AGENT') {
      throw new TypeError('Unsupported treatment in authoritative V5 pairing.');
    }
    identities.set(run.metadata.runId, (identities.get(run.metadata.runId) ?? 0) + 1);
    const key = authoritativePairKey(run);
    const group = groups.get(key);
    if (group) group.push(run);
    else groups.set(key, [run]);
  }
  return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, group]) => {
    const baseline = group.filter((run) => run.metadata.mode === 'BASELINE');
    const multi = group.filter((run) => run.metadata.mode === 'MULTI_AGENT');
    const reasons: PairExclusion[] = [];
    if (group.some((run) => identities.get(run.metadata.runId) !== 1)) reasons.push('DUPLICATE_RUN_ID');
    if (baseline.length > 1 || multi.length > 1) reasons.push('DUPLICATE_TREATMENT');
    let completeness: PairCompleteness;
    if (reasons.length) completeness = 'DUPLICATE_TREATMENT';
    else if (!baseline.length || !multi.length) {
      completeness = baseline.length ? 'BASELINE_ONLY' : 'MULTI_AGENT_ONLY';
      reasons.push('MISSING_TREATMENT');
    } else {
      const b = baseline[0]!;
      const m = multi[0]!;
      if (b.replication.treatmentOrder === m.replication.treatmentOrder) reasons.push('TREATMENT_ORDER_CONFLICT');
      if (!isDeepStrictEqual(b.fixtureSnapshot, m.fixtureSnapshot)) reasons.push('FIXTURE_MISMATCH');
      if (b.metadata.taskId !== m.metadata.taskId) reasons.push('TASK_MISMATCH');
      if (b.metadata.category !== m.metadata.category) reasons.push('CATEGORY_MISMATCH');
      completeness = reasons.length ? 'IDENTITY_MISMATCH' : 'COMPLETE';
      if (!isDeepStrictEqual(b.experimentProfile.modelConfig, m.experimentProfile.modelConfig) ||
        b.experimentProfile.configFingerprint !== m.experimentProfile.configFingerprint ||
        !isDeepStrictEqual(b.experimentProfile.configFingerprintPayload, m.experimentProfile.configFingerprintPayload)) {
        reasons.push('CONFIG_MISMATCH');
      }
    }
    const identity = group[0]!.replication;
    return {
      authoritativePairKey: key, pairingKind: 'V5_AUTHORITATIVE',
      convention: 'PHASE_13_INTENTIONAL_SHARED_IDENTITY',
      experimentId: identity.experimentId, blockId: identity.blockId, replicateId: identity.replicateId,
      completeness,
      comparability: completeness !== 'COMPLETE' ? 'NOT_APPLICABLE' : reasons.length ? 'NON_COMPARABLE' : 'COMPARABLE',
      exclusionReasons: reasons,
      members: group.map((run) => ({ runId: run.metadata.runId, mode: run.metadata.mode,
        treatmentOrder: run.replication.treatmentOrder })).sort((left, right) =>
        left.mode.localeCompare(right.mode) || left.runId.localeCompare(right.runId) ||
        left.treatmentOrder - right.treatmentOrder)
    };
  });
}
