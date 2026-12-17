import type { AnalyticsNumericMetric, AnalyticsRunView } from '../types/analytics.js';
import type { OracleName, OracleStatus } from '../types/domain.js';
import type { StoredRunV5 } from '../types/experimentV5.js';
import { NUMERIC_METRICS } from './AnalyticsSemantics.js';
import { buildAuthoritativePairs, type AuthoritativePair } from './AuthoritativePairing.js';

export interface PairingInput {
  readonly run: StoredRunV5;
  readonly analytics: AnalyticsRunView;
}
type Exclusion = 'PAIR_NOT_COMPLETE' | 'NON_COMPARABLE' | 'NOT_ELIGIBLE' | 'UNAVAILABLE';
type AutonomousOutcome = 'BOTH_SUCCESS' | 'BASELINE_ONLY_SUCCESS' | 'MULTI_AGENT_ONLY_SUCCESS' | 'BOTH_FAILURE';
type OracleOutcome = 'BOTH_PASS' | 'BASELINE_ONLY_PASS' | 'MULTI_AGENT_ONLY_PASS' | 'BOTH_FAIL';
const oracles: readonly OracleName[] = ['APPLICABILITY', 'BUILD_SYNTAX', 'SEMGREP', 'FUNCTIONAL_TEST'];
const oracleEligible = (status: OracleStatus | null) => status === 'PASS' || status === 'FAIL';

export function pairedOracleOutcome(baseline: OracleStatus | null, multiAgent: OracleStatus | null): OracleOutcome | null {
  if (!oracleEligible(baseline) || !oracleEligible(multiAgent)) return null;
  return baseline === 'PASS' ? multiAgent === 'PASS' ? 'BOTH_PASS' : 'BASELINE_ONLY_PASS'
    : multiAgent === 'PASS' ? 'MULTI_AGENT_ONLY_PASS' : 'BOTH_FAIL';
}

function finalOracle(input: PairingInput, oracle: OracleName): OracleStatus | null {
  const semantic = input.run.semanticIterations.at(-1);
  if (semantic) return semantic.oracleObservations.find((item) => item.oracle === oracle)?.status ?? null;
  return oracle === 'APPLICABILITY' ? input.run.technicalGateObservations?.at(-1)?.result?.status ?? null : null;
}

function groupLedger(groups: readonly AuthoritativePair[]) {
  const states = {
    COMPLETE: { runs: 0, groups: 0 }, BASELINE_ONLY: { runs: 0, groups: 0 },
    MULTI_AGENT_ONLY: { runs: 0, groups: 0 }, DUPLICATE_TREATMENT: { runs: 0, groups: 0 },
    IDENTITY_MISMATCH: { runs: 0, groups: 0 }
  };
  const treatmentOrders: Record<string, number> = {};
  for (const group of groups) {
    states[group.completeness].runs += group.members.length;
    states[group.completeness].groups += 1;
    for (const member of group.members) {
      const key = `${member.mode}:${member.treatmentOrder}`;
      treatmentOrders[key] = (treatmentOrders[key] ?? 0) + 1;
    }
  }
  return {
    totalV5Runs: groups.reduce((sum, group) => sum + group.members.length, 0),
    candidateGroups: groups.length, completePairs: states.COMPLETE.groups,
    nonComparablePairs: groups.filter((group) => group.comparability === 'NON_COMPARABLE').length,
    states, treatmentOrders: Object.fromEntries(Object.entries(treatmentOrders).sort(([a], [b]) => a.localeCompare(b)))
  };
}

export function aggregateAuthoritativePairing(inputs: readonly PairingInput[]) {
  const groups = buildAuthoritativePairs(inputs.map((input) => input.run));
  const eligibleIds = new Set(groups.filter((group) => group.completeness === 'COMPLETE')
    .flatMap((group) => group.members.map((member) => member.runId)));
  const byId = new Map(inputs.filter((input) => eligibleIds.has(input.run.metadata.runId))
    .map((input) => [input.run.metadata.runId, input]));
  const pairs = groups.map((group) => {
    // Cardinality and globally duplicated IDs are rejected before resolving either member.
    const b = group.completeness === 'COMPLETE'
      ? byId.get(group.members.find((member) => member.mode === 'BASELINE')!.runId) : undefined;
    const m = group.completeness === 'COMPLETE'
      ? byId.get(group.members.find((member) => member.mode === 'MULTI_AGENT')!.runId) : undefined;
    const comparable = group.comparability === 'COMPARABLE' &&
      b?.analytics.comparability === 'COMPARABLE' && m?.analytics.comparability === 'COMPARABLE';
    const exclusion: Exclusion | null = group.completeness !== 'COMPLETE' ? 'PAIR_NOT_COMPLETE'
      : !comparable ? 'NON_COMPARABLE' : null;
    const numeric = NUMERIC_METRICS.map((metric) => {
      const baseline = b?.analytics.metrics[metric] ?? null;
      const multiAgent = m?.analytics.metrics[metric] ?? null;
      const bothAvailable = baseline !== null && multiAgent !== null;
      const eligible = metric === 'successfulTokens'
        ? b?.analytics.autonomousSuccess === true && m?.analytics.autonomousSuccess === true
        : metric === 'verifiedTokens' ? b?.run.session.candidateVerified === true && m?.run.session.candidateVerified === true : true;
      const reason: Exclusion | null = exclusion ?? (!eligible ? 'NOT_ELIGIBLE' : !bothAvailable ? 'UNAVAILABLE' : null);
      const delta = reason === null && baseline !== null && multiAgent !== null ? multiAgent - baseline : null;
      if (delta !== null && !Number.isFinite(delta)) throw new RangeError(`Non-finite paired difference: ${metric}.`);
      return { metric, baseline, multiAgent, bothAvailable, exclusion: reason, delta };
    });
    const bs = b?.analytics.autonomousSuccess ?? null;
    const ms = m?.analytics.autonomousSuccess ?? null;
    const autonomousOutcome: AutonomousOutcome | null = exclusion !== null || bs === null || ms === null ? null
      : bs ? ms ? 'BOTH_SUCCESS' : 'BASELINE_ONLY_SUCCESS' : ms ? 'MULTI_AGENT_ONLY_SUCCESS' : 'BOTH_FAILURE';
    const oracleObservations = oracles.map((oracle) => {
      const baseline = b ? finalOracle(b, oracle) : null;
      const multiAgent = m ? finalOracle(m, oracle) : null;
      const outcome = exclusion === null ? pairedOracleOutcome(baseline, multiAgent) : null;
      return { oracle, baseline, multiAgent, outcome,
        exclusion: outcome !== null ? null : exclusion ?? 'ORACLE_STATE_NOT_COMPARABLE' as const };
    });
    const coverage = (input: PairingInput | undefined) =>
      input && finalOracle(input, 'BUILD_SYNTAX') !== null && finalOracle(input, 'BUILD_SYNTAX') !== 'BLOCKED'
        ? input.analytics.buildCoverage.at(-1) ?? null : null;
    return {
      ...group, comparable,
      comparability: group.completeness !== 'COMPLETE' ? 'NOT_APPLICABLE' as const
        : comparable ? 'COMPARABLE' as const : 'NON_COMPARABLE' as const,
      exclusionReasons: group.completeness === 'COMPLETE' && group.comparability === 'COMPARABLE' && !comparable
        ? [...group.exclusionReasons, 'RUN_NOT_COMPARABLE' as const] : group.exclusionReasons,
      numeric, autonomousOutcome, oracleObservations,
      humanAugmented: { baseline: b?.analytics.humanAugmented ?? null, multiAgent: m?.analytics.humanAugmented ?? null },
      buildCoverage: { baseline: coverage(b), multiAgent: coverage(m) }
    };
  });
  const numeric = NUMERIC_METRICS.map((metric: AnalyticsNumericMetric) => {
    const rows = pairs.map((pair) => pair.numeric.find((row) => row.metric === metric)!);
    const deltas = rows.flatMap((row) => row.delta === null ? [] : [row.delta]);
    const exclusions: Record<Exclusion, number> = { PAIR_NOT_COMPLETE: 0, NON_COMPARABLE: 0, NOT_ELIGIBLE: 0, UNAVAILABLE: 0 };
    for (const row of rows) if (row.exclusion !== null) exclusions[row.exclusion] += 1;
    const meanDelta = deltas.length ? deltas.reduce((sum, delta) => sum + delta / deltas.length, 0) : null;
    if (meanDelta !== null && !Number.isFinite(meanDelta)) throw new RangeError(`Non-finite paired mean: ${metric}.`);
    return { metric, population: pairs.length, completePairs: groups.filter((group) => group.completeness === 'COMPLETE').length,
      comparable: pairs.filter((pair) => pair.comparable).length,
      availableBoth: pairs.filter((pair) => pair.comparable && pair.numeric.find((row) => row.metric === metric)!.bothAvailable).length,
      excluded: pairs.length - deltas.length, denominator: deltas.length, meanDelta, exclusions };
  });
  const outcomes: Record<AutonomousOutcome, number> = { BOTH_SUCCESS: 0, BASELINE_ONLY_SUCCESS: 0, MULTI_AGENT_ONLY_SUCCESS: 0, BOTH_FAILURE: 0 };
  for (const pair of pairs) if (pair.autonomousOutcome !== null) outcomes[pair.autonomousOutcome] += 1;
  const autonomousDenominator = pairs.filter((pair) => pair.autonomousOutcome !== null).length;
  const oracleSummaries = oracles.map((oracle) => {
    const observations = pairs.map((pair) => pair.oracleObservations.find((item) => item.oracle === oracle)!);
    const counts: Record<OracleOutcome, number> = { BOTH_PASS: 0, BASELINE_ONLY_PASS: 0, MULTI_AGENT_ONLY_PASS: 0, BOTH_FAIL: 0 };
    for (const observation of observations) if (observation.outcome !== null) counts[observation.outcome] += 1;
    const denominator = observations.filter((item) => item.outcome !== null).length;
    return { oracle, counts, denominator, excluded: pairs.length - denominator };
  });
  const buildCoverage: Record<string, number> = {};
  let coverageDenominator = 0;
  for (const pair of pairs) {
    if (pair.comparable && pair.buildCoverage.baseline !== null && pair.buildCoverage.multiAgent !== null) {
      const key = `${pair.buildCoverage.baseline}/${pair.buildCoverage.multiAgent}`;
      buildCoverage[key] = (buildCoverage[key] ?? 0) + 1;
      coverageDenominator += 1;
    }
  }
  const blocks = new Map<string, AuthoritativePair[]>();
  for (const group of pairs) {
    const key = JSON.stringify([group.experimentId, group.blockId]);
    const block = blocks.get(key);
    if (block) block.push(group);
    else blocks.set(key, [group]);
  }
  return {
    pairingKind: 'V5_AUTHORITATIVE' as const, convention: 'PHASE_13_INTENTIONAL_SHARED_IDENTITY' as const,
    deltaDirection: 'MULTI_AGENT_MINUS_BASELINE' as const,
    oracleObservationScope: 'LAST_AUTONOMOUS_SEMANTIC_ITERATION_OR_EARLY_TECHNICAL_GATE' as const,
    ledger: groupLedger(pairs), pairs, numeric,
    autonomous: { counts: outcomes, denominator: autonomousDenominator, excluded: pairs.length - autonomousDenominator },
    oracles: oracleSummaries,
    buildCoverage: { counts: Object.fromEntries(Object.entries(buildCoverage).sort(([a], [b]) => a.localeCompare(b))),
      denominator: coverageDenominator, excluded: pairs.length - coverageDenominator },
    blocks: [...blocks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([blockKey, members]) => ({
      blockKey, experimentId: members[0]!.experimentId, blockId: members[0]!.blockId, ...groupLedger(members)
    }))
  };
}

export type AuthoritativePairingReport = ReturnType<typeof aggregateAuthoritativePairing>;
