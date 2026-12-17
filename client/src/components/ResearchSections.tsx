import React from 'react';
import { BarChart3, CircleCheck, Database, FileText, FlaskConical, Info, Link2, RefreshCw, ScatterChart, Settings, ShieldCheck, Table2, Terminal, Timer, Trophy } from 'lucide-react';
import type { AggregatedMetricsReport, RunSummary } from '../../../src/types/analytics.js';
import { MetricDisplay } from './MetricDisplay.js';
import { formatNumber, formatRate, formatDuration, isObservedNumber, metricSupport } from '../utils/semanticDisplay.js';
import { AuthoritativePairingDisplay, formatPairedDifference } from './AuthoritativePairingDisplay.js';

export const ANALYTICS_SECTIONS = ['Overview', 'Performance', 'Efficiency', 'Oracles', 'Runs'] as const;
export type AnalyticsSection = typeof ANALYTICS_SECTIONS[number];
export function AnalyticsNavigation({ value, onChange }: {
  readonly value: AnalyticsSection; readonly onChange: (value: AnalyticsSection) => void;
}): React.JSX.Element {
  return <nav className="section-tabs" aria-label="Analytics sections">{ANALYTICS_SECTIONS.map((section) =>
    <button key={section} aria-pressed={section === value} onClick={() => onChange(section)}>{section}</button>)}</nav>;
}
const modes = [{ key: 'BASELINE', label: 'Baseline' }, { key: 'MULTI_AGENT', label: 'Multi-Agent' }] as const;
function OverviewLegend(): React.JSX.Element {
  return <div className="ao-legend">{modes.map(({ key, label }) =>
    <span key={key}><i className={`ao-${key}`} />{label}</span>)}</div>;
}

function OverviewSuccessChart({ groups, compact = false }: {
  readonly groups: readonly { readonly label: string; readonly runs: readonly RunSummary[] }[];
  readonly compact?: boolean;
}): React.JSX.Element {
  if (groups.length === 0) return <p className="ao-empty">No comparable autonomous outcomes for these filters.</p>;
  const width = Math.max(compact ? 400 : 340, groups.length * 115 + 55);
  const plotWidth = width - 55;
  const barWidth = compact ? 48 : 33;
  return <div className="ao-chart-scroll"><svg viewBox={compact ? `0 0 ${width} 168` : `0 12 ${width} 174`}
    style={{ width: '100%', minWidth: groups.length > 3 ? width : undefined }} role="img" aria-label="Autonomous success percentages by strategy">
    <title>Comparable observed autonomous outcomes only. Missing observations are not zero.</title>
    {[0, 25, 50, 75, 100].map((tick) => <g key={tick}>
      <line x1="42" x2={width - 10} y1={140 - tick * 1.12} y2={140 - tick * 1.12} className="ao-gridline" />
      <text x="35" y={144 - tick * 1.12} textAnchor="end">{tick}%</text>
    </g>)}
    {groups.map((group, index) => {
      const center = 42 + (index + .5) * plotWidth / groups.length;
      return <g key={group.label}>
        {modes.map(({ key, label }, modeIndex) => {
          const observed = group.runs.filter((run) => run.metadata.mode === key);
          const successes = observed.filter((run) => run.analytics?.autonomousSuccess === true).length;
          const rate = observed.length > 0 ? successes / observed.length * 100 : null;
          const x = center + (modeIndex === 0 ? -barWidth - 3 : 3);
          return <g key={key}><title>{group.label} · {label}: {rate === null ? 'Not available' : `${successes}/${observed.length} (${formatRate(rate)})`}</title>
            {rate !== null && <rect x={x} y={140 - rate * 1.12} width={barWidth} height={rate * 1.12} rx="2" className={`ao-${key}`} />}
            <text x={x + barWidth / 2} y={rate === null ? 131 : 132 - rate * 1.12} textAnchor="middle">{rate === null ? 'N/A' : formatRate(rate)}</text>
          </g>;
        })}
        <text x={center} y="158" textAnchor="middle">
          <title>{group.label}</title>{group.label.length > 22 ? `${group.label.slice(0, 20)}...` : group.label}
        </text>
      </g>;
    })}
    <text x={width / 2} y="181" textAnchor="middle">Comparable runs · unpaired autonomous success</text>
  </svg></div>;
}

function OverviewTokenChart({ report, labels = false }: {
  readonly report: AggregatedMetricsReport; readonly labels?: boolean;
}): React.JSX.Element {
  const points = modes.flatMap(({ key, label }) => {
    const observations = report.comparison?.modes[key];
    const tokens = observations?.metrics.tokens.value;
    const success = observations?.autonomousSuccess.value;
    return isObservedNumber(tokens) && tokens >= 0 && isObservedNumber(success)
      ? [{ key, label, tokens, success, tokenSupport: metricSupport(observations?.metrics.tokens),
        successSupport: metricSupport(observations?.autonomousSuccess) }] : [];
  });
  if (points.length === 0) return <p className="ao-empty">No observed strategy means for these filters.</p>;
  const maxLog = Math.max(1, Math.ceil(Math.log10(Math.max(...points.map((point) => point.tokens)) + 1)));
  const ticks = [0, ...Array.from({ length: maxLog }, (_, index) => 10 ** (index + 1))];
  return <div className="ao-chart-scroll"><svg viewBox="0 12 340 174" style={{ width: '100%' }} role="img" aria-label="Strategy mean autonomous success versus observed token usage">
    <title>Backend strategy means with independent observed denominators. Token axis uses log10(1 + tokens).</title>
    {[0, 25, 50, 75, 100].map((tick) => <g key={tick}>
      <line x1="45" x2="325" y1={140 - tick * 1.12} y2={140 - tick * 1.12} className="ao-gridline" />
      <text x="38" y={144 - tick * 1.12} textAnchor="end">{tick}%</text>
    </g>)}
    {ticks.map((tick) => {
      const x = 45 + Math.min(maxLog, Math.log10(tick + 1)) / maxLog * 280;
      return <g key={tick}><line x1={x} x2={x} y1="28" y2="140" className="ao-gridline" />
        <text x={x} y="158" textAnchor="middle">{formatNumber(tick)}</text></g>;
    })}
    {points.map((point) => <g key={point.key}>
      <title>{point.label}: {formatNumber(point.tokens)} tokens; {formatRate(point.success)} success. Tokens: {point.tokenSupport}. Success: {point.successSupport}.</title>
      <circle cx={45 + Math.log10(point.tokens + 1) / maxLog * 280} cy={140 - point.success * 1.12} r="5" className={`ao-${point.key}`} />
      {labels && <text x={45 + Math.log10(point.tokens + 1) / maxLog * 280 - 8}
        y={132 - point.success * 1.12} textAnchor="end">{point.label}</text>}
    </g>)}
    <text x="185" y="181" textAnchor="middle">Mean tokens / run (log10(1+x))</text>
    <text x="12" y="84" textAnchor="middle" transform="rotate(-90 12 84)">Autonomous success</text>
  </svg></div>;
}

export function ResearchOverview({ report, runs }: {
  readonly report: AggregatedMetricsReport; readonly runs: readonly RunSummary[];
}): React.JSX.Element {
  const outcomes = report.authoritativePairing?.autonomous;
  const pairedDifference = outcomes && outcomes.denominator > 0
    ? (outcomes.counts.MULTI_AGENT_ONLY_SUCCESS - outcomes.counts.BASELINE_ONLY_SUCCESS) / outcomes.denominator * 100 : null;
  const observedRuns = React.useMemo(() => runs.filter((run) =>
    run.analytics?.comparability === 'COMPARABLE' && typeof run.analytics.autonomousSuccess === 'boolean'), [runs]);
  const categories = React.useMemo(() => ['REPAIR', 'CREATE'].map((label) => ({
    label, runs: observedRuns.filter((run) => run.metadata.category === label)
  })).filter((group) => group.runs.length > 0), [observedRuns]);
  const models = React.useMemo(() => [...new Set(observedRuns.map((run) => run.metadata.modelName))].sort().map((label) => ({
    label, runs: observedRuns.filter((run) => run.metadata.modelName === label)
  })), [observedRuns]);
  return <>
    <section className="ao-hero">
      <header className="ao-card-heading"><span className="ao-info" aria-hidden="true">i</span><div><h2>Autonomous Success</h2>
        <p>Percentage of runs with a successful autonomous outcome. Strategies use comparable observations.</p></div></header>
      <div className="ao-comparison">
        {modes.map(({ key, label }) => {
          const metric = report.comparison?.modes[key].autonomousSuccess;
          const rate = isObservedNumber(metric?.value) ? metric.value : null;
          return <section key={key} title={metricSupport(metric)}><h3>{label} {key === 'BASELINE' ? '(Single-Agent)' : '(Self-Refinement)'}</h3>
            <div className="ao-success-value"><strong>{rate === null ? 'N/A' : formatRate(rate)}</strong>
              <div className="ao-bar" title={rate === null ? 'Not available' : undefined}>
                {rate !== null && <span className={`ao-${key}`} style={{ width: `${rate}%` }} />}</div>
              <span>{formatNumber(metric?.numerator)} / {formatNumber(metric?.denominator)} runs</span></div></section>;
        })}
        <section className="ao-paired"><h3>Observed paired difference</h3>
          <strong>{pairedDifference === null ? 'N/A' : `${pairedDifference > 0 ? '+' : ''}${pairedDifference.toFixed(1)} pp`}</strong>
          <p>Among {formatNumber(outcomes?.denominator)} comparable autonomous-outcome pairs.<br />Not a causal treatment-effect estimate.</p></section>
      </div>
      <p className="ao-overall">Overall autonomous success: {formatRate(report.analytics?.autonomousSuccess.value)} ({formatNumber(report.analytics?.autonomousSuccess.numerator)} / {formatNumber(report.analytics?.autonomousSuccess.denominator)} selected runs).</p>
      <div className="ao-kpis">
        <section title="Backend-eligible runs"><Database size={19} aria-hidden="true" /><span>Valid runs</span><strong>{formatNumber(report.analytics?.eligibleRuns)}</strong></section>
        <section><Link2 size={19} aria-hidden="true" /><span>Complete pairs</span><strong>{formatNumber(report.authoritativePairing?.ledger.completePairs)}</strong></section>
        <section title={metricSupport(report.analytics?.metrics.tokens)}><FileText size={19} aria-hidden="true" /><span>Mean tokens / run</span><strong>{formatNumber(report.analytics?.metrics.tokens.value)}</strong></section>
        <section title={metricSupport(report.analytics?.metrics.inferenceDurationMs)}><Timer size={19} aria-hidden="true" /><span>Mean inference / run</span><strong>{formatDuration(report.analytics?.metrics.inferenceDurationMs.value)}</strong></section>
        <section title={metricSupport(report.analytics?.metrics.oracleDurationMs)}><Timer size={19} aria-hidden="true" /><span>Mean oracle / run</span><strong>{formatDuration(report.analytics?.metrics.oracleDurationMs.value)}</strong></section>
      </div>
    </section>
    <div className="ao-charts">
      <section className="ao-chart-card"><header className="ao-chart-heading"><span className="ao-info" aria-hidden="true">i</span><FileText size={17} aria-hidden="true" />
        <div><h2>Autonomous Success by Task Category</h2><p>Comparable outcomes for REPAIR and CREATE.</p></div></header>
        <OverviewLegend /><OverviewSuccessChart groups={categories} /></section>
      <section className="ao-chart-card"><header className="ao-chart-heading"><span className="ao-info" aria-hidden="true">i</span><Settings size={17} aria-hidden="true" />
        <div><h2>Performance vs Token Usage</h2><p>Strategy means; independent observed denominators.</p></div></header>
        <OverviewLegend /><OverviewTokenChart report={report} /></section>
      <section className="ao-chart-card"><header className="ao-chart-heading"><span className="ao-info" aria-hidden="true">i</span>
        <div><h2>Autonomous Success by Model</h2><p>Comparable observed outcomes, grouped by model.</p></div></header>
        <OverviewLegend /><OverviewSuccessChart groups={models} /></section>
    </div>
  </>;
}
export function ResearchMethodology({ report }: { readonly report: AggregatedMetricsReport }): React.JSX.Element {
  const paired = report.authoritativePairing?.numeric.find((metric) => metric.metric === 'tokens');
  return <p className="ao-method-note">Unpaired descriptive observations; missing values are not zero. Token counts across different tokenizers are not equivalent units.
    {' '}Authoritative paired token difference (Multi-Agent minus Baseline): {formatPairedDifference(paired?.meanDelta ?? null)}, n={formatNumber(paired?.denominator)}.</p>;
}
function PerformanceHeading({ icon, title, subtitle }: {
  readonly icon: React.ReactNode; readonly title: string; readonly subtitle: string;
}): React.JSX.Element {
  return <header className="pf-card-heading"><span className="pf-icon" aria-hidden="true">{icon}</span>
    <div><h2>{title}</h2><p>{subtitle}</p></div></header>;
}
function PerformanceRates({ report, functional = false }: {
  readonly report: AggregatedMetricsReport; readonly functional?: boolean;
}): React.JSX.Element {
  return <div className="pf-rates">{modes.map(({ key, label }) => {
    const metric = functional ? report.comparison?.modes[key].oracles.FUNCTIONAL_TEST?.passRate
      : report.comparison?.modes[key].autonomousSuccess;
    const rate = isObservedNumber(metric?.value) ? metric.value : null;
    return <section key={key} title={metricSupport(metric)}>
      <h3>{label} {key === 'BASELINE' ? '(Single-Agent)' : '(Self-Refinement)'}</h3>
      <div className="pf-rate"><strong>{rate === null ? 'N/A' : formatRate(rate)}</strong>
        <div className="ao-bar">{rate !== null && <span className={`ao-${key}`} style={{ width: `${rate}%` }} />}</div>
        <span>{isObservedNumber(metric?.numerator) ? formatNumber(metric.numerator) : '—'} / {isObservedNumber(metric?.denominator) ? formatNumber(metric.denominator) : '—'}</span>
      </div>
    </section>;
  })}</div>;
}
export function ResearchPerformance({ report, runs }: {
  readonly report: AggregatedMetricsReport; readonly runs: readonly RunSummary[];
}): React.JSX.Element {
  const observed = runs.filter((run) =>
    run.analytics?.comparability === 'COMPARABLE' && typeof run.analytics.autonomousSuccess === 'boolean');
  const categories = ['REPAIR', 'CREATE'].map((label) => ({
    label, runs: observed.filter((run) => run.metadata.category === label)
  })).filter((group) => group.runs.length > 0);
  const models = [...new Set(observed.map((run) => run.metadata.modelName))].sort().map((label) => ({
    label, runs: observed.filter((run) => run.metadata.modelName === label)
  }));
  const pairing = report.authoritativePairing;
  const outcomes = pairing?.autonomous;
  const denominator = outcomes?.denominator ?? 0;
  const baseline = outcomes && denominator > 0
    ? (outcomes.counts.BOTH_SUCCESS + outcomes.counts.BASELINE_ONLY_SUCCESS) / denominator * 100 : null;
  const multiAgent = outcomes && denominator > 0
    ? (outcomes.counts.BOTH_SUCCESS + outcomes.counts.MULTI_AGENT_ONLY_SUCCESS) / denominator * 100 : null;
  const difference = outcomes && denominator > 0
    ? (outcomes.counts.MULTI_AGENT_ONLY_SUCCESS - outcomes.counts.BASELINE_ONLY_SUCCESS) / denominator * 100 : null;
  const differenceLabel = difference === null ? 'N/A' : `${difference > 0 ? '+' : ''}${difference.toFixed(1)} pp`;
  const pairedMetrics = [
    { key: 'tokens', label: 'Token usage (mean)', duration: false },
    { key: 'inferenceDurationMs', label: 'Inference time (mean)', duration: true },
    { key: 'oracleDurationMs', label: 'Oracle time (mean)', duration: true }
  ] as const;
  return <div className="pf-dashboard">
    <div className="pf-top">
      <section className="pf-card pf-success">
        <PerformanceHeading icon={<Trophy size={20} />} title="Autonomous Success" subtitle="Percentage of runs with a successful autonomous outcome." />
        <PerformanceRates report={report} />
        <div className="pf-difference"><h3>Observed paired difference</h3><strong>{differenceLabel}</strong>
          <p>Among {isObservedNumber(outcomes?.denominator) ? formatNumber(outcomes.denominator) : '—'} complete comparable pairs.<br />Not a causal treatment-effect estimate.</p></div>
      </section>
      <section className="pf-card">
        <PerformanceHeading icon={<FlaskConical size={23} />} title="Functional Test Oracle Pass Rate" subtitle="Percentage of runs with passing functional tests." />
        <PerformanceRates report={report} functional />
      </section>
    </div>
    <div className="pf-middle">
      <section className="pf-card pf-chart">
        <PerformanceHeading icon={<BarChart3 size={24} />} title="Performance by Task Category" subtitle="Autonomous success by task category and strategy." />
        <OverviewLegend /><OverviewSuccessChart groups={categories} compact />
      </section>
      <section className="pf-card pf-chart">
        <PerformanceHeading icon={<BarChart3 size={24} />} title="Performance by Model" subtitle="Autonomous success by model and strategy." />
        <OverviewLegend /><OverviewSuccessChart groups={models} compact />
      </section>
      <section className="pf-card pf-pairing">
        <PerformanceHeading icon={<Link2 size={24} />} title="Authoritative Pairing (V5)" subtitle="Complete comparable tasks with authoritative pairing." />
        <div className="pf-table-scroll"><table className="pf-pairing-table"><thead><tr><th>Metric</th><th>Baseline</th><th>Multi-Agent</th><th>Δ (M − B)</th></tr></thead>
          <tbody><tr><td>Autonomous success</td><td>{baseline === null ? 'N/A' : formatRate(baseline)}</td>
            <td>{multiAgent === null ? 'N/A' : formatRate(multiAgent)}</td><td>{differenceLabel}</td></tr>
            {pairedMetrics.map(({ key, label, duration }) => {
              const metric = pairing?.numeric.find((item) => item.metric === key);
              const delta = metric && metric.denominator > 0 && isObservedNumber(metric.meanDelta) ? metric.meanDelta : null;
              return <tr key={key}><td>{label}</td><td title="Per-strategy means are not exposed by the paired report.">—</td>
                <td title="Per-strategy means are not exposed by the paired report.">—</td>
                <td>{delta === null ? 'N/A' : duration ? `${delta >= 0 ? '+' : '−'}${formatDuration(Math.abs(delta))}` : formatPairedDifference(delta)}</td></tr>;
            })}
            <tr><td>Complete pairs</td><td>{pairing ? formatNumber(pairing.ledger.completePairs) : 'N/A'}</td>
              <td>{pairing ? formatNumber(pairing.ledger.completePairs) : 'N/A'}</td><td>—</td></tr>
          </tbody></table></div>
        {pairing && <div className="pf-pairing-evidence"><AuthoritativePairingDisplay report={pairing} /></div>}
      </section>
    </div>
    <div className="pf-bottom">
      <section className="pf-card pf-distribution">
        <PerformanceHeading icon={<ScatterChart size={21} />} title="Performance Distribution" subtitle="Observed binary outcomes (0% / 100%); dashed markers show strategy success rates." />
        <svg viewBox="0 0 760 104" role="img" aria-label="Observed autonomous outcomes by strategy, with aggregate success markers">
          {[0, 20, 40, 60, 80, 100].map((tick) => <g key={tick}><line x1={80 + tick * 6.5} x2={80 + tick * 6.5} y1="13" y2="72" className="ao-gridline" />
            <text x={80 + tick * 6.5} y="88" textAnchor="middle">{tick}%</text></g>)}
          {modes.map(({ key, label }, modeIndex) => {
            const row = observed.filter((run) => run.metadata.mode === key);
            const mean = report.comparison?.modes[key].autonomousSuccess.value;
            const y = 28 + modeIndex * 30;
            return <g key={key}><text x="66" y={y + 4} textAnchor="end">{label}</text>
              <line x1="80" x2="730" y1={y} y2={y} className="ao-gridline" />
              {[false, true].map((success) => {
                const outcomesInRow = row.filter((run) => run.analytics?.autonomousSuccess === success);
                return outcomesInRow.map((run, index) => <circle key={run.metadata.runId} className={`ao-${key}`} r="2.1"
                  cx={success ? 730 : 80} cy={y + (index - (outcomesInRow.length - 1) / 2) * Math.min(4.5, 23 / Math.max(1, outcomesInRow.length - 1))}>
                  <title>{label} · {run.metadata.taskId}: {success ? '100%' : '0%'}</title></circle>);
              })}
              {isObservedNumber(mean) ? <g><line x1={80 + mean * 6.5} x2={80 + mean * 6.5} y1={y - 14} y2={y + 13} className={`pf-mean ao-${key}`} />
                <text x={84 + mean * 6.5} y={y - 13}>{formatRate(mean)}</text></g>
                : <text x="405" y={y - 5} textAnchor="middle">N/A</text>}
            </g>;
          })}
          <text x="405" y="103" textAnchor="middle">Autonomous success (%)</text>
        </svg>
      </section>
      <aside className="pf-card pf-consider">
        <PerformanceHeading icon={<BarChart3 size={25} />} title="What to consider" subtitle="" />
        <ul><li>Observed metrics may use different denominators.</li><li>Paired differences use complete comparable pairs only.</li>
          <li>Associations are not causal effects.</li><li>Use the other tabs for efficiency, oracles and individual runs.</li></ul>
      </aside>
    </div>
  </div>;
}
export function StrategyComparison({ report }: { readonly report: AggregatedMetricsReport }): React.JSX.Element {
  return <div className="strategy-grid">{modes.map(({ key, label }) => <section key={key} className={`strategy-card strategy-${key.toLowerCase()}`}>
    <span className="eyebrow">{label}</span><MetricDisplay label={`${label} — autonomous success (unpaired)`}
      metric={report.comparison?.modes[key].autonomousSuccess} unit="rate" />
    <MetricDisplay label={`${label} — Functional Test pass rate`}
      metric={report.comparison?.modes[key].oracles.FUNCTIONAL_TEST?.passRate} unit="rate" />
  </section>)}</div>;
}
function efficiencyNumber(value: number): string {
  return Math.abs(value) >= 1000
    ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
    : formatNumber(value);
}
function EfficiencyBarChart({ groups, metric }: {
  readonly groups: readonly { readonly label: string; readonly runs: readonly RunSummary[] }[];
  readonly metric: 'tokens' | 'inferenceDurationMs';
}): React.JSX.Element {
  const observations = groups.map((group) => ({
    label: group.label,
    values: modes.map(({ key, label }) => {
      const values = group.runs.filter((run) => run.metadata.mode === key)
        .flatMap((run) => {
          const value = run.analytics?.metrics[metric];
          return isObservedNumber(value) && value >= 0 ? [value] : [];
        });
      return { key, label, count: values.length,
        mean: values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null };
    })
  }));
  const available = observations.flatMap((group) => group.values.flatMap(({ mean }) => mean === null ? [] : [mean]));
  if (available.length === 0) return <p className="ao-empty">N/A — no observed values for these filters.</p>;
  const duration = metric === 'inferenceDurationMs';
  const scale = duration ? 1000 : 1;
  const rawStep = Math.max(1, ...available.map((value) => value / scale)) * 1.15 / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const maximum = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude * 4;
  const width = Math.max(350, groups.length * 115 + 55);
  return <div className="ao-chart-scroll"><svg viewBox={`0 15 ${width} 153`}
    style={{ minWidth: groups.length > 3 ? width : undefined }} role="img"
    aria-label={duration ? 'Observed mean inference seconds by model and strategy' : 'Observed mean token usage by task category and strategy'}>
    <title>Comparable observed run means; missing observations are excluded, not zero.</title>
    {[0, .25, .5, .75, 1].map((fraction) => <g key={fraction}>
      <line x1="43" x2={width - 10} y1={137 - fraction * 107} y2={137 - fraction * 107} className="ao-gridline" />
      <text x="36" y={141 - fraction * 107} textAnchor="end">{efficiencyNumber(maximum * fraction)}</text>
    </g>)}
    {observations.map((group, index) => {
      const center = 43 + (index + .5) * (width - 53) / observations.length;
      return <g key={group.label}>{group.values.map(({ key, label, count, mean }, modeIndex) => {
        const height = mean === null ? 0 : mean / scale / maximum * 107;
        const x = center + (modeIndex === 0 ? -37 : 3);
        return <g key={key}><title>{group.label} · {label}: {mean === null ? 'N/A' : duration ? formatDuration(mean) : formatNumber(mean)}; n={count}</title>
          {mean !== null && <rect x={x} y={137 - height} width="34" height={height} rx="2" className={`ao-${key}`} />}
          <text x={x + 17} y={130 - height} textAnchor="middle">{mean === null ? 'N/A'
            : duration && mean > 0 && mean < 1000 ? formatDuration(mean) : efficiencyNumber(mean / scale)}</text>
        </g>;
      })}<text x={center} y="156" textAnchor="middle"><title>{group.label}</title>
          {group.label.length > 21 ? `${group.label.slice(0, 19)}...` : group.label}</text></g>;
    })}
    {duration && <text x="11" y="85" transform="rotate(-90 11 85)" textAnchor="middle">Seconds</text>}
  </svg></div>;
}
export function EfficiencyMetrics({ report, runs }: {
  readonly report: AggregatedMetricsReport; readonly runs: readonly RunSummary[];
}): React.JSX.Element {
  const metrics = [
    { key: 'tokens', title: 'Token Usage', subtitle: 'Mean total tokens per run.', icon: <Database size={22} />, duration: false },
    { key: 'inferenceDurationMs', title: 'Inference Duration', subtitle: 'Mean inference time per run.', icon: <Timer size={23} />, duration: true },
    { key: 'oracleDurationMs', title: 'Oracle Duration', subtitle: 'Mean verification (oracle) time per run.', icon: <Timer size={23} />, duration: true },
    { key: 'semanticIterations', title: 'Semantic Iterations', subtitle: 'Mean semantic iterations per run.', icon: <RefreshCw size={23} />, duration: false }
  ] as const;
  const display = (value: number | null | undefined, duration: boolean): string =>
    !isObservedNumber(value) ? 'N/A' : duration ? formatDuration(value) : efficiencyNumber(value);
  const observed = runs.filter((run) => run.analytics?.comparability === 'COMPARABLE');
  const categories = ['REPAIR', 'CREATE'].map((label) => ({
    label, runs: observed.filter((run) => run.metadata.category === label)
  }));
  const models = [...new Set(observed.map((run) => run.metadata.modelName))].sort().map((label) => ({
    label, runs: observed.filter((run) => run.metadata.modelName === label)
  }));
  const takeaways = metrics.flatMap(({ key, title, duration }) => {
    const baseline = report.comparison?.modes.BASELINE.metrics[key].value;
    const multiAgent = report.comparison?.modes.MULTI_AGENT.metrics[key].value;
    return isObservedNumber(baseline) && isObservedNumber(multiAgent)
      ? [`${title}: ${display(multiAgent, duration)} vs ${display(baseline, duration)} (M/B).`] : [];
  });
  const baselineSuccess = report.comparison?.modes.BASELINE.autonomousSuccess.value;
  const multiAgentSuccess = report.comparison?.modes.MULTI_AGENT.autonomousSuccess.value;
  if (isObservedNumber(baselineSuccess) && isObservedNumber(multiAgentSuccess))
    takeaways.unshift(`Autonomous success: ${formatRate(multiAgentSuccess)} vs ${formatRate(baselineSuccess)} (M/B).`);
  return <div className="ef-dashboard">
    <div className="ef-kpis">{metrics.map(({ key, title, subtitle, icon, duration }) => {
      const paired = report.authoritativePairing?.numeric.find((item) => item.metric === key);
      const delta = paired && paired.denominator > 0 && isObservedNumber(paired.meanDelta) ? paired.meanDelta : null;
      const maximum = Math.max(1, ...modes.flatMap(({ key: mode }) => {
        const value = report.comparison?.modes[mode].metrics[key].value;
        return isObservedNumber(value) ? [value] : [];
      }));
      return <section className="ef-card ef-kpi" key={key}>
        <PerformanceHeading icon={icon} title={title} subtitle={subtitle} />
        <div className="ef-values">{modes.map(({ key: mode, label }) => {
          const observation = report.comparison?.modes[mode].metrics[key];
          const value = observation?.value;
          return <div key={mode} title={metricSupport(observation)}><span>{label}</span>
            <div className="ao-bar">{isObservedNumber(value) && <span className={`ao-${mode}`} style={{ width: `${value / maximum * 100}%` }} />}</div>
            <strong>{display(value, duration)}</strong></div>;
        })}</div>
        <div className="ef-paired" title="Multi-Agent minus Baseline, authoritative complete comparable pairs only.">
          <div><strong>{delta === null ? 'N/A' : `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${display(Math.abs(delta), duration)}`}</strong>
            <small>n={formatNumber(paired?.denominator)} pairs</small></div>
          <span>Observed paired difference<br />(complete pairs only)</span>
        </div>
      </section>;
    })}</div>
    <div className="ef-charts">
      <section className="ef-card ef-chart">
        <PerformanceHeading icon={<BarChart3 size={23} />} title="Token Usage by Task Category" subtitle="Mean total tokens per comparable observed run." />
        <OverviewLegend /><EfficiencyBarChart groups={categories} metric="tokens" />
      </section>
      <section className="ef-card ef-chart">
        <PerformanceHeading icon={<Timer size={23} />} title="Inference Duration by Model" subtitle="Mean inference time per comparable observed run." />
        <OverviewLegend /><EfficiencyBarChart groups={models} metric="inferenceDurationMs" />
      </section>
      <section className="ef-card ef-chart">
        <PerformanceHeading icon={<ScatterChart size={23} />} title="Token Usage vs Autonomous Success" subtitle="Each point is a strategy mean for the selected scope." />
        <OverviewLegend /><OverviewTokenChart report={report} labels />
      </section>
    </div>
    <div className="ef-bottom">
      <section className="ef-card ef-stages">
        <PerformanceHeading icon={<Timer size={23} />} title="Execution Time by Stage" subtitle="Mean duration per run for each observed pipeline stage." />
        <OverviewLegend />
        <div className="ef-stage-empty"><strong>N/A</strong><span>Per-stage timings are not exposed by the current Analytics data.</span></div>
      </section>
      <aside className="ef-card ef-takeaways">
        <PerformanceHeading icon={<BarChart3 size={23} />} title="Key takeaways" subtitle="" />
        {takeaways.length > 0 ? <ul>{takeaways.map((text) => <li key={text}>{text}</li>)}</ul>
          : <p>No observed strategy comparisons for these filters.</p>}
        <p className="ef-method-note">M/B: Multi-Agent / Baseline. Unpaired means with independent denominators. Different tokenizers are not equivalent units.</p>
      </aside>
    </div>
  </div>;
}
const oracleDefinitions = [
  { key: 'APPLICABILITY', label: 'Applicability', description: 'Can the patch be applied?', icon: <FileText size={20} /> },
  { key: 'BUILD_SYNTAX', label: 'Build / Syntax', description: 'Does the code compile?', icon: <Terminal size={20} /> },
  { key: 'SEMGREP', label: 'Semgrep SAST', description: 'Are there security findings?', icon: <ShieldCheck size={20} /> },
  { key: 'FUNCTIONAL_TEST', label: 'Functional Tests', description: 'Do the tests pass?', icon: <CircleCheck size={20} /> }
] as const;
const oracleStatuses = [
  { key: 'PASS', label: 'PASS', description: 'Oracle executed and passed.' },
  { key: 'FAIL', label: 'FAIL', description: 'Oracle executed and reported failure.' },
  { key: 'EXECUTION_ERROR', label: 'ERROR', description: 'Oracle execution error.' },
  { key: 'BLOCKED', label: 'BLOCKED', description: 'Oracle could not execute because a prerequisite was unmet.' },
  { key: 'NOT_AVAILABLE', label: 'NOT AVAILABLE', description: 'No observation available.' }
] as const;
type OracleKey = typeof oracleDefinitions[number]['key'];
type OracleStatus = typeof oracleStatuses[number]['key'];
function oracleTotal(states: Readonly<Partial<Record<OracleStatus, number>>> | undefined): number | null {
  const counts = oracleStatuses.map(({ key }) => states?.[key]);
  return counts.every((count): count is number => isObservedNumber(count) && count >= 0)
    ? counts.reduce((sum, count) => sum + count, 0) : null;
}
function OracleStatusLegend(): React.JSX.Element {
  return <div className="oc-status-legend">{oracleStatuses.map(({ key, label, description }) =>
    <span key={key} title={description}><i className={`oc-${key}`} />{label}</span>)}</div>;
}
function OraclePassChart({ groups, labelsAbove = false }: {
  readonly groups: readonly { readonly label: string; readonly oracle: OracleKey; readonly runs: readonly RunSummary[] }[];
  readonly labelsAbove?: boolean;
}): React.JSX.Element {
  const width = Math.max(labelsAbove ? 420 : 310, groups.length * 100 + 35);
  const offset = labelsAbove ? 16 : 0;
  if (groups.length === 0) return <p className="ao-empty">— No observed model results for these filters.</p>;
  return <div className="ao-chart-scroll"><svg viewBox={`0 0 ${width} ${labelsAbove ? 121 : 130}`}
    style={{ minWidth: !labelsAbove && groups.length > 3 ? width : undefined }} role="img"
    aria-label={labelsAbove ? 'Oracle PASS rates for the selected task category by strategy' : 'Functional Test Oracle PASS rates by model and strategy'}>
    <title>Comparable observed PASS / (PASS + FAIL) results only; other statuses and missing observations are excluded.</title>
    {[0, 20, 40, 60, 80, 100].map((tick) => <g key={tick}>
      <line x1="30" x2={width - 5} y1={98 + offset - tick * .78} y2={98 + offset - tick * .78} className="ao-gridline" />
      <text x="25" y={101 + offset - tick * .78} textAnchor="end">{tick}%</text>
    </g>)}
    {groups.map((group, index) => {
      const center = 30 + (index + .5) * (width - 35) / groups.length;
      return <g key={group.label}>
        {modes.map(({ key, label }, modeIndex) => {
          const observations = group.runs.filter((run) => run.metadata.mode === key && run.analytics?.comparability === 'COMPARABLE')
            .flatMap((run) => run.analytics?.oracles ?? [])
            .filter((observation) => observation.oracle === group.oracle && (observation.status === 'PASS' || observation.status === 'FAIL'));
          const passed = observations.filter((observation) => observation.status === 'PASS').length;
          const rate = observations.length > 0 ? passed / observations.length * 100 : null;
          const x = center + (modeIndex === 0 ? -31 : 3);
          return <g key={key}><title>{group.label} · {label}: {passed}/{observations.length}; {rate === null ? '—' : formatRate(rate)}</title>
            {rate !== null && <rect x={x} y={98 + offset - rate * .78} width="28" height={rate * .78} rx="2" className={`ao-${key}`} />}
            <text x={x + 14} y={rate === null ? 91 + offset : 92 + offset - rate * .78} textAnchor="middle">{rate === null ? '—' : formatRate(rate)}</text>
          </g>;
        })}
        <text x={center} y={labelsAbove ? 10 : 117} textAnchor="middle"><title>{group.label}</title>
          {group.label.length > 22 ? `${group.label.slice(0, 20)}...` : group.label}</text>
      </g>;
    })}
  </svg></div>;
}
export function OracleMetrics({ report, runs, category, onCategoryChange }: {
  readonly report: AggregatedMetricsReport; readonly runs: readonly RunSummary[];
  readonly category: 'ALL' | 'REPAIR' | 'CREATE';
  readonly onCategoryChange: (category: 'REPAIR' | 'CREATE') => void;
}): React.JSX.Element {
  const categoryGroups = oracleDefinitions.map(({ key, label }) => ({ label, oracle: key, runs }));
  const modelGroups = [...new Set(runs.filter((run) => run.analytics?.comparability === 'COMPARABLE')
    .map((run) => run.metadata.modelName))].sort().map((label) => ({
    label, oracle: 'FUNCTIONAL_TEST' as const, runs: runs.filter((run) => run.metadata.modelName === label)
  }));
  return <div className="oc-dashboard">
    <section className="oc-card oc-outcomes">
      <div className="oc-card-top">
        <PerformanceHeading icon={<ShieldCheck size={22} />} title="Oracle Outcomes by Strategy"
          subtitle="Distribution of recorded oracle observations for each strategy." />
        <OracleStatusLegend />
      </div>
      <div className="oc-oracles">{oracleDefinitions.map(({ key, label, description, icon }) =>
        <section className="oc-oracle" key={key}>
          <PerformanceHeading icon={icon} title={label} subtitle={description} />
          {modes.map(({ key: mode, label: strategy }) => {
            const observation = report.comparison?.modes[mode].oracles[key];
            const total = oracleTotal(observation?.states);
            return <div className="oc-strategy" key={mode}>
              <span>{strategy}</span><div className="oc-status-bar" role="img"
                aria-label={`${label} · ${strategy}: ${total === null ? 'unavailable' : `${formatNumber(total)} recorded observations`}`}>
                {total !== null && total > 0 ? oracleStatuses.map(({ key: status, label: statusLabel }) => {
                  const count = observation?.states[status];
                  if (!isObservedNumber(count) || count <= 0) return null;
                  const percentage = count / total * 100;
                  return <span key={status} className={`oc-${status}`} style={{ width: `${percentage}%` }}
                    title={`${statusLabel}: ${formatNumber(count)} / ${formatNumber(total)} (${formatRate(percentage)})`}>
                    {percentage >= 12 && <small>{formatRate(percentage)}</small>}
                  </span>;
                }) : <span className="oc-no-observations">{total === 0 ? '— (0 observations)' : '—'}</span>}
              </div>
            </div>;
          })}
        </section>)}</div>
    </section>
    <div className="oc-middle">
      <section className="oc-card oc-chart oc-category">
        <div className="oc-card-top">
          <PerformanceHeading icon={<BarChart3 size={24} />} title="Oracle Pass Rate by Task Category"
            subtitle="PASS rate for each oracle, selected category and strategy." />
          <div className="oc-category-selector" role="group" aria-label="Oracle chart task category">
            {(['REPAIR', 'CREATE'] as const).map((value) => <button key={value} type="button" aria-pressed={category === value}
              title={`Apply the existing ${value} task-category filter`} onClick={() => onCategoryChange(value)}>{value}</button>)}
          </div>
        </div>
        <OraclePassChart groups={categoryGroups} labelsAbove /><OverviewLegend />
      </section>
      <section className="oc-card oc-chart">
        <PerformanceHeading icon={<BarChart3 size={24} />} title="Oracle Pass Rate by Model"
          subtitle="Functional Test PASS rate by model and strategy." />
        <OverviewLegend /><OraclePassChart groups={modelGroups} />
      </section>
      <aside className="oc-card oc-reading">
        <PerformanceHeading icon={<Info size={20} />} title="How to read these results" subtitle="" />
        <dl>{oracleStatuses.map(({ key, label, description }) => <div key={key}>
          <dt><i className={`oc-${key}`} />{label}</dt><dd>{description}</dd>
        </div>)}</dl>
      </aside>
    </div>
    <section className="oc-card oc-details">
      <PerformanceHeading icon={<Table2 size={21} />} title="Detailed Oracle Results"
        subtitle="Recorded status counts; PASS rates use backend-eligible PASS/FAIL observations." />
      <div className="oc-table-scroll"><table className="oc-table">
        <colgroup><col style={{ width: '10%' }} /><col span={12} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /></colgroup>
        <thead><tr><th rowSpan={2} scope="col">Oracle</th>
          <th colSpan={6} scope="colgroup">Baseline (Single-Agent)</th><th colSpan={6} scope="colgroup">Multi-Agent (Self-Refinement)</th>
          <th rowSpan={2} scope="col">PASS rate (Baseline)</th><th rowSpan={2} scope="col">PASS rate (Multi-Agent)</th></tr>
          <tr>{modes.map(({ key }) => <React.Fragment key={key}>
            {oracleStatuses.map(({ key: status, label }) => <th key={status} scope="col">{status === 'NOT_AVAILABLE' ? 'N/A' : label}</th>)}
            <th scope="col">Total</th>
          </React.Fragment>)}</tr></thead>
        <tbody>{oracleDefinitions.map(({ key, label }) => <tr key={key}><th scope="row">{label}</th>
          {modes.map(({ key: mode }) => {
            const observation = report.comparison?.modes[mode].oracles[key];
            const total = oracleTotal(observation?.states);
            return <React.Fragment key={mode}>
              {oracleStatuses.map(({ key: status }) => <td key={status}>{isObservedNumber(observation?.states[status]) ? formatNumber(observation.states[status]) : '—'}</td>)}
              <td>{total === null ? '—' : formatNumber(total)}</td>
            </React.Fragment>;
          })}
          {modes.map(({ key: mode }) => {
            const metric = report.comparison?.modes[mode].oracles[key]?.passRate;
            return <td className="oc-pass-rate" key={mode} title={metricSupport(metric)}>{isObservedNumber(metric?.value) ? formatRate(metric.value) : '—'}</td>;
          })}
        </tr>)}</tbody>
      </table></div>
    </section>
  </div>;
}
