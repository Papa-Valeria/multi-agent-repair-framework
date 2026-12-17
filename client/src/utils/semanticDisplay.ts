import type { AnalyticsMetric, AnalyticsRunView } from '../../../src/types/analytics.js';
import type { OracleStatus, WorkbenchSessionState } from '../../../src/types/domain.js';
import type { PersistedStoredRun } from '../../../src/types/storedRun.js';

export type PresentationState = 'AVAILABLE' | 'UNAVAILABLE' | 'NOT_COMPARABLE' | 'UNKNOWN' | 'EXCLUDED';
const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
export const isObservedNumber = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function formatNumber(value: number | null | undefined, absence = 'Unavailable'): string {
  return isObservedNumber(value) ? numberFormat.format(value) : absence;
}

export function formatRate(value: number | null | undefined, absence = 'Unavailable'): string {
  return isObservedNumber(value) ? `${numberFormat.format(value)}%` : absence;
}

export function formatDuration(value: number | null | undefined, absence = 'Unavailable'): string {
  if (!isObservedNumber(value)) return absence;
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${numberFormat.format(value)} ms`;
}

export function formatTokens(value: number | null | undefined, absence = 'Unavailable'): string {
  return isObservedNumber(value) ? `${numberFormat.format(value)} tokens` : absence;
}

export function formatBoolean(value: boolean | null | undefined, absence = 'Unavailable'): string {
  return value === true ? 'Yes' : value === false ? 'No' : absence;
}

export function formatComparability(value: AnalyticsRunView['comparability'] | undefined): string {
  switch (value) {
    case 'COMPARABLE': return 'COMPARABLE — Comparable';
    case 'NOT_COMPARABLE': return 'NOT_COMPARABLE — Not comparable';
    default: return 'UNKNOWN — Comparability unknown';
  }
}

export function oracleLabel(status: OracleStatus | null | undefined): string {
  switch (status) {
    case 'PASS': return 'PASS — Passed';
    case 'FAIL': return 'FAIL — Failed';
    case 'NOT_AVAILABLE': return 'NOT_AVAILABLE — Unavailable';
    case 'EXECUTION_ERROR': return 'EXECUTION_ERROR — Execution error';
    case 'BLOCKED': return 'BLOCKED — Blocked';
    default: return 'Not observed — no Oracle result';
  }
}

export function autonomousLabel(status: WorkbenchSessionState['autonomousStatus'] | null | undefined): string {
  switch (status) {
    case 'CONVERGED': return 'Autonomous: Succeeded (CONVERGED)';
    case 'UNRESOLVED': return 'Autonomous: Unresolved';
    case 'FAILED': return 'Autonomous: Failed';
    case 'INFRASTRUCTURE_ERROR': return 'Autonomous: Infrastructure error';
    default: return 'Autonomous: Not observed';
  }
}

export function metricPresentation(metric: AnalyticsMetric | undefined): { state: PresentationState; absence: string } {
  if (!metric) return { state: 'UNKNOWN', absence: 'Unknown — analytics observation not supplied' };
  if (metric.denominator > 0 && isObservedNumber(metric.value)) return { state: 'AVAILABLE', absence: '' };
  if (metric.population === 0) return { state: 'UNAVAILABLE', absence: 'No observations' };
  if (metric.exclusions.NOT_COMPARABLE === metric.population) return { state: 'NOT_COMPARABLE', absence: 'Not comparable' };
  if (metric.exclusions.LEGACY_UNKNOWN === metric.population) return { state: 'UNKNOWN', absence: 'Unknown — legacy observation unavailable' };
  if (metric.exclusions.NOT_ELIGIBLE === metric.population) return { state: 'EXCLUDED', absence: 'No eligible observations' };
  return { state: 'UNAVAILABLE', absence: 'Unavailable — no observed values' };
}

export function metricSupport(metric: AnalyticsMetric | undefined): string {
  if (!metric) return 'Observation support: Unknown';
  const reasons = Object.entries(metric.exclusions).filter(([, count]) => count > 0)
    .map(([reason, count]) => `${reason}: ${formatNumber(count)}`).join('; ');
  return `Observed: ${formatNumber(metric.included)} / ${formatNumber(metric.population)}; ` +
    `Numerator: ${formatNumber(metric.numerator)}; denominator: ${formatNumber(metric.denominator)}; ` +
    `Excluded: ${formatNumber(metric.excluded)}${reasons ? ` (${reasons})` : ''}`;
}

function isStringRecord(value: unknown): value is Readonly<Record<string, string>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.values(value).every((item) => typeof item === 'string');
}

export function replayPresentation(run: PersistedStoredRun) {
  if (run.schemaVersion !== 5) {
    return { modelConfig: run.modelConfig, targetSources: run.targetSources,
      testSources: run.schemaVersion === 4 ? run.testSources : null };
  }
  const manifest = run.fixtureSnapshot.manifest;
  const record = typeof manifest === 'object' && manifest !== null && !Array.isArray(manifest) ? manifest : null;
  const targets = record && 'targetSources' in record ? record.targetSources : null;
  const tests = record && 'testSources' in record ? record.testSources : null;
  return { modelConfig: run.experimentProfile.modelConfig,
    targetSources: isStringRecord(targets) ? targets : null,
    testSources: isStringRecord(tests) ? tests : null };
}
