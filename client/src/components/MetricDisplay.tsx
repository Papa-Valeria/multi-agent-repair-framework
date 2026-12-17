import React from 'react';
import type { AggregatedMetricsReport, AnalyticsMetric, AnalyticsNumericMetric } from '../../../src/types/analytics.js';
import { formatDuration, formatNumber, formatRate, formatTokens, metricPresentation, metricSupport } from '../utils/semanticDisplay.js';

export function MetricDisplay({ label, metric, unit = 'number' }: {
  readonly label: string;
  readonly metric: AnalyticsMetric | undefined;
  readonly unit?: 'number' | 'rate' | 'duration' | 'tokens';
}): React.JSX.Element {
  const presentation = metricPresentation(metric);
  const formatter = unit === 'rate' ? formatRate : unit === 'duration' ? formatDuration : unit === 'tokens' ? formatTokens : formatNumber;
  const value = presentation.state === 'AVAILABLE' ? formatter(metric?.value) : presentation.absence;
  return <section aria-label={label} data-state={presentation.state} className="metric-card"
    style={{ background: 'var(--surface, #fff)', border: '1px solid var(--border, #e2e8f0)', borderRadius: 12, padding: 20, minWidth: 0, overflowWrap: 'anywhere' }}>
    <strong>{label}</strong>
    <div className="metric-value" aria-label={`${label}: ${value}`}>{value}</div>
    {unit === 'rate' && presentation.state === 'AVAILABLE' && metric?.value !== null && metric?.value !== undefined &&
      <div className="rate-track" aria-hidden="true"><div style={{ width: `${Math.min(100, Math.max(0, metric.value))}%` }} /></div>}
    <details className="metric-support"><summary>Observation support</summary>{metricSupport(metric)}</details>
  </section>;
}

const LABELS: Readonly<Record<AnalyticsNumericMetric, string>> = {
  tokens: 'Total tokens', successfulTokens: 'Tokens per autonomous success', verifiedTokens: 'Tokens per verified candidate',
  promptTokens: 'Prompt tokens', completionTokens: 'Completion tokens', coderTokens: 'Coder tokens', reviewerTokens: 'Reviewer tokens',
  inferenceDurationMs: 'Inference duration', coderInferenceDurationMs: 'Coder inference duration',
  reviewerInferenceDurationMs: 'Reviewer inference duration', oracleDurationMs: 'Oracle duration',
  totalDurationMs: 'Total autonomous duration', orchestrationOverheadMs: 'Orchestration CPU (diagnostic)',
  semanticIterations: 'Semantic iterations', technicalAttempts: 'Technical attempts', coderInvocations: 'Coder invocations',
  reviewerInvocations: 'Reviewer invocations', candidates: 'Candidates', appliedCandidates: 'Applied candidates (not verified count)',
  residualSastCount: 'Residual SAST findings', processAddedLines: 'Process added lines', processDeletedLines: 'Process deleted lines',
  finalAddedLines: 'Final autonomous added lines', finalDeletedLines: 'Final autonomous deleted lines',
  processCodeChurnLines: 'Process churn', finalCodeChurnLines: 'Final autonomous churn'
};

const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 10 };
const MODES = [{ key: 'BASELINE', label: 'Baseline' }, { key: 'MULTI_AGENT', label: 'Multi-Agent' }] as const;

export function AnalyticsOverview({ report }: { readonly report: AggregatedMetricsReport }): React.JSX.Element {
  return <section aria-label="Phase 9 analytics">
    <h3>Autonomous outcome and human finalization</h3>
    <p>Human finalization does not change the autonomous outcome. Raw runs: {formatNumber(report.totalRuns)}.</p>
    <div style={grid}>
      <MetricDisplay label="Autonomous success" metric={report.analytics?.autonomousSuccess} unit="rate" />
      <MetricDisplay label="Human-Augmented finalization" metric={report.analytics?.humanAugmented} unit="rate" />
      <MetricDisplay label="Human override among approved runs" metric={report.analytics?.approvedHumanAugmented} unit="rate" />
    </div>
    <h3>Unpaired cross-mode description</h3>
    <p>No matched-task or causal improvement is implied. V5 pairing is deferred to Phase 13.</p>
    <div style={grid}>{MODES.map(({ key, label }) => <MetricDisplay key={key}
      label={`${label} — comparable autonomous success`} metric={report.comparison?.modes[key].autonomousSuccess} unit="rate" />)}</div>
    {MODES.map(({ key, label }) => <details key={key} style={{ marginTop: 12 }}>
      <summary>{label}: observed metrics, comparability and Oracle states (unpaired)</summary>
      <p>Comparable: {formatNumber(report.comparison?.modes[key].comparableCount)}; not comparable:{' '}
        {formatNumber(report.comparison?.modes[key].notComparableCount)}; unknown:{' '}
        {formatNumber(report.comparison?.modes[key].unknownComparabilityCount)}.</p>
      <div style={grid}>{(Object.keys(LABELS) as AnalyticsNumericMetric[]).map((name) =>
        <MetricDisplay key={name} label={`${label} — ${LABELS[name]}`}
          metric={report.comparison?.modes[key].metrics[name]}
          unit={name.endsWith('DurationMs') || name === 'orchestrationOverheadMs' ? 'duration' : name.toLowerCase().includes('tokens') ? 'tokens' : 'number'} />)}</div>
      {Object.entries(report.comparison?.modes[key].oracles ?? {}).map(([oracle, observation]) =>
        <div key={oracle}>
          <MetricDisplay label={`${label} — ${oracle} pass rate`} metric={observation.passRate} unit="rate" />
          <p>{Object.entries(observation.states).map(([state, count]) => `${state}: ${formatNumber(count)}`).join(' · ')}</p>
        </div>)}
      <p>Build coverage — complete: {formatNumber(report.comparison?.modes[key].buildCoverage.COMPLETE)};
        {' '}incomplete: {formatNumber(report.comparison?.modes[key].buildCoverage.INCOMPLETE)};
        {' '}unavailable: {formatNumber(report.comparison?.modes[key].buildCoverage.UNAVAILABLE)}.</p>
    </details>)}
  </section>;
}
