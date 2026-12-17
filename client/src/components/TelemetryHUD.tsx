import React from 'react';
import type { ComputationalTelemetry } from '../types.js';
import type { RunSummary } from '../../../src/types/analytics.js';
import { formatDuration, formatNumber, formatTokens } from '../utils/semanticDisplay.js';

interface Props {
  readonly telemetry: ComputationalTelemetry;
  readonly overallTelemetry?: ComputationalTelemetry | undefined;
  readonly summary?: RunSummary | undefined;
  readonly currentIteration: number;
  readonly maxIterations: number;
}

export const TelemetryHUD: React.FC<Props> = ({ telemetry, overallTelemetry, summary, currentIteration, maxIterations }) => {
  const metrics = summary?.analytics?.metrics;
  const liveTotal = telemetry.tokenUsageAvailable && telemetry.promptTokens !== null && telemetry.completionTokens !== null
    ? telemetry.promptTokens + telemetry.completionTokens : null;
  const total = summary ? metrics?.tokens : liveTotal;
  const inference = summary ? metrics?.inferenceDurationMs : telemetry.inferenceDurationMs;
  const oracle = summary ? metrics?.oracleDurationMs : telemetry.oracleDurationAvailable ? telemetry.oracleDurationMs : null;
  const fields = [
    { label: summary ? 'Semantic iterations (recorded)' : 'Session iteration target',
      value: summary ? formatNumber(metrics?.semanticIterations, 'Unknown — legacy counter')
        : `${formatNumber(currentIteration)} / ${formatNumber(maxIterations)}` },
    { label: summary ? 'Total run token footprint' : 'Observed token footprint', value: formatTokens(total) },
    { label: 'LLM inference duration', value: formatDuration(inference) },
    { label: 'Oracle duration', value: formatDuration(oracle) },
    { label: 'Total autonomous duration', value: formatDuration(summary ? metrics?.totalDurationMs : telemetry.totalDurationMs) },
    { label: 'Orchestration CPU — NODE_PROCESS_CPU (diagnostic)',
      value: formatDuration(summary ? metrics?.orchestrationOverheadMs : (overallTelemetry ?? telemetry).orchestrationOverheadMs) }
  ];
  return <section aria-label="Telemetry" style={{ display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12,
    background: 'var(--surface, #fff)', padding: '20px', borderRadius: 12, border: '1px solid var(--border, #e2e8f0)' }}>
    {fields.map(({ label, value }) => <div key={label} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <span style={{ fontSize: 12, color: 'var(--muted, #64748b)', display: 'block' }}>{label}</span>
      <div aria-label={`${label}: ${value}`} style={{ fontSize: 22, fontWeight: 600, color: 'var(--text, #1e293b)' }}>{value}</div>
    </div>)}
  </section>;
};
